// headful.mts 보조: 가상 화면을 띄우고 Xvfb PID 를 알린 뒤 신호를 기다려요
const D = await import("../../src/lib/platforms/display.ts");
const d = await D.ensureDisplay();
console.log(`READY ${d}`);
setInterval(() => {}, 1000);
