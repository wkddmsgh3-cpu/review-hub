import http from "node:http";
import net from "node:net";
import dns from "node:dns";
import type { AddressInfo } from "node:net";

/**
 * 원격 브라우저 전용 '출구 검문소' (로컬 프록시).
 * 브라우저의 모든 연결(페이지·이미지·스크립트·웹소켓·리다이렉트 중간 단계·팝업·워커)이 이 프록시를 지나요.
 *  - 이름을 프록시가 직접 DNS 로 풀고, 나온 IP 중 하나라도 내부망·로컬·메타데이터 대역이면 연결 전에 거절해요.
 *  - 검사한 바로 그 IP 로 접속해요 (검사 후 이름이 다른 IP 로 바뀌는 DNS 재바인딩 차단).
 *  - https(443) 연결만 허용해요. 평문 http 요청과 다른 포트는 거절해요.
 * 브라우저는 QUIC(UDP)을 끄고 WebRTC 도 프록시 밖으로 못 나가게 띄워요 (browser.ts).
 *
 * EGRESS_UPSTREAM(테스트용): 상위 프록시를 거쳐야만 인터넷에 나갈 수 있는 개발 환경에서만 써요.
 * 이때도 IP 검사는 먼저 하지만, 실제 접속 IP 는 상위 프록시가 정해서 재바인딩 차단은 보장되지 않아요.
 */

export type Lookup = (host: string) => Promise<string[]>;

const defaultLookup: Lookup = async (host) => (await dns.promises.lookup(host, { all: true, verbatim: true })).map((a) => a.address);

function v4ToNum(ip: string) {
  return ip.split(".").reduce((n, p) => n * 256 + Number(p), 0);
}
const V4_BLOCK: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

function v4Blocked(ip: string) {
  const n = v4ToNum(ip);
  return V4_BLOCK.some(([base, bits]) => {
    const size = 2 ** (32 - bits);
    const b = v4ToNum(base);
    return n >= b && n < b + size;
  });
}

function expandV6(ip: string): number[] | null {
  let s = ip.toLowerCase().split("%")[0];
  // 끝이 IPv4 표기면 16비트 두 칸으로 바꿔요 (::ffff:1.2.3.4)
  const m = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    if (!net.isIPv4(m[2])) return null;
    const n = v4ToNum(m[2]);
    s = `${m[1]}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, tail] = s.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined ? (tail ? tail.split(":") : []) : null;
  const parts = t === null ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
  if (parts.length !== 8) return null;
  return parts.map((p) => parseInt(p || "0", 16));
}

/** 이 IP 로 나가면 안 되는지 (내부망·로컬·링크로컬·멀티캐스트·문서용·IPv4 매핑 포함) */
export function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) return v4Blocked(ip);
  if (!net.isIPv6(ip)) return true;
  const w = expandV6(ip);
  if (!w) return true;
  const embedded = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  if (w.every((x) => x === 0)) return true; // ::
  if (w.slice(0, 7).every((x) => x === 0) && w[7] === 1) return true; // ::1
  if (w.slice(0, 5).every((x) => x === 0) && (w[5] === 0xffff || w[5] === 0)) return v4Blocked(embedded(w[6], w[7])); // ::ffff:a.b.c.d, ::a.b.c.d
  if (w[0] === 0x64 && w[1] === 0xff9b) return v4Blocked(embedded(w[6], w[7])); // NAT64
  if (w[0] === 0x2002) return v4Blocked(embedded(w[1], w[2])); // 6to4
  if ((w[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 내부망
  if ((w[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 링크로컬
  if ((w[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 (예전 사이트로컬)
  if ((w[0] & 0xff00) === 0xff00) return true; // 멀티캐스트
  if (w[0] === 0x2001 && w[1] === 0x0db8) return true; // 문서용
  return false;
}

export type Decision = { ok: true; ip: string } | { ok: false; reason: string };

/** host:port 로 나가도 되는지 판단하고, 접속할 IP 를 골라요 */
export async function decide(host: string, port: number, lookup: Lookup = defaultLookup): Promise<Decision> {
  const h = host.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (port !== 443) return { ok: false, reason: `port ${port}` };
  if (!h) return { ok: false, reason: "empty host" };
  let ips: string[];
  if (net.isIP(h)) ips = [h];
  else {
    if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return { ok: false, reason: "local name" };
    try {
      ips = await lookup(h);
    } catch {
      return { ok: false, reason: "dns" };
    }
  }
  if (!ips.length) return { ok: false, reason: "dns" };
  // 하나라도 내부 IP 가 섞여 있으면 거절 (DNS 라운드로빈에 내부 주소를 숨기는 경우)
  if (ips.some(isBlockedIp)) return { ok: false, reason: "private ip" };
  // IPv6 경로가 없는 서버가 많아서 IPv4 를 먼저 써요
  return { ok: true, ip: ips.find((ip) => net.isIPv4(ip)) ?? ips[0] };
}

export type EgressStats = { allowed: number; denied: number; lastDenied: string[] };
type Egress = { port: number; stats: EgressStats; close: () => Promise<void> };

const g = globalThis as unknown as { __egress?: Promise<Egress> };

function upstream(): URL | null {
  const u = process.env.EGRESS_UPSTREAM;
  return u ? new URL(u) : null;
}

/** 프록시를 (프로세스당 하나) 띄우고 포트를 돌려줘요 */
export function startEgress(lookup: Lookup = defaultLookup): Promise<Egress> {
  if (g.__egress) return g.__egress;
  g.__egress = new Promise<Egress>((resolve, reject) => {
    const stats: EgressStats = { allowed: 0, denied: 0, lastDenied: [] };
    const deny = (what: string) => {
      stats.denied++;
      stats.lastDenied = [what, ...stats.lastDenied].slice(0, 20);
    };
    const server = http.createServer((req, res) => {
      // 평문 http (프록시용 절대주소 요청) 는 모두 거절
      deny(`http ${(() => {
        try {
          return new URL(req.url ?? "").host;
        } catch {
          return "?";
        }
      })()}`);
      res.writeHead(403, { connection: "close" }).end();
    });
    server.on("connect", async (req: http.IncomingMessage, client: net.Socket, head: Buffer) => {
      client.on("error", () => {});
      const target = req.url ?? "";
      const m = target.match(/^\[?([^\]]*?)\]?:(\d+)$/);
      const host = m?.[1] ?? "";
      const port = Number(m?.[2] ?? 0);
      const d = await decide(host, port, lookup);
      if (!d.ok) {
        deny(`${host}:${port} (${d.reason})`);
        client.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n");
        return;
      }
      stats.allowed++;
      const up = upstream();
      const remote = up ? net.connect(Number(up.port), up.hostname) : net.connect(port, d.ip);
      remote.setTimeout(30_000, () => remote.destroy());
      remote.on("error", () => client.destroy());
      client.on("close", () => remote.destroy());
      remote.once("connect", () => {
        if (up) {
          remote.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n\r\n`);
          let buf = Buffer.alloc(0);
          const onData = (chunk: Buffer) => {
            buf = Buffer.concat([buf, chunk]);
            const end = buf.indexOf("\r\n\r\n");
            if (end < 0) return;
            remote.off("data", onData);
            if (!/^HTTP\/1\.[01] 200/.test(buf.toString("latin1", 0, end))) return client.destroy();
            remote.setTimeout(0);
            client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
            const rest = buf.subarray(end + 4);
            if (rest.length) client.write(rest);
            if (head.length) remote.write(head);
            remote.pipe(client);
            client.pipe(remote);
          };
          remote.on("data", onData);
        } else {
          remote.setTimeout(0);
          client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          if (head.length) remote.write(head);
          remote.pipe(client);
          client.pipe(remote);
        }
      });
    });
    server.on("clientError", (_e, sock) => sock.destroy());
    server.on("error", reject);
    // 이 컴퓨터 안에서만 접속 가능
    server.listen(0, "127.0.0.1", () => {
      server.unref();
      resolve({
        port: (server.address() as AddressInfo).port,
        stats,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
  g.__egress.catch(() => (g.__egress = undefined));
  return g.__egress;
}

export async function egressStats() {
  return g.__egress ? (await g.__egress).stats : null;
}
