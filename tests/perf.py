# Speed check: CPU use while Taster sits still, and frames per second while scrolling, per tab.
# Run with TASTER_FAKE_KEYS=0 (no simulated key presses). Headless Chromium draws on the CPU, so the numbers are
# worse than on a real desktop; compare them before and after a change.
import os, time
def chrome_ticks():
    t = 0
    for d in os.listdir("/proc"):
        if not d.isdigit(): continue
        try: st = open(f"/proc/{d}/stat").read()
        except OSError: continue
        if "chrom" in st[st.index("(") + 1:st.rindex(")")]:
            f = st[st.rindex(")") + 2:].split(); t += int(f[11]) + int(f[12])
    return t
FPS = """(sel) => new Promise((done) => { const m = document.querySelector(sel); let d = 4, n = 0; const t = performance.now();
  const f = () => { m.scrollTop += d; if (m.scrollTop + m.clientHeight >= m.scrollHeight - 1 || m.scrollTop <= 0) d = -d;
    n++; if (performance.now() - t < 3000) requestAnimationFrame(f); else done(Math.round(n / 3)); }; f(); })"""
sleep(1.5)
for tab in ["keymap", "lighting", "macros", "tester", "settings", "firmware"]:
    ev(f"showTab('{tab}')"); sleep(1.5)
    a = chrome_ticks(); time.sleep(4); idle = (chrome_ticks() - a) / os.sysconf("SC_CLK_TCK") / 4 * 100
    scroll = ev(f"({FPS})('main')") if ev("document.querySelector('main').scrollHeight > innerHeight + 20") else "-"
    print(f"{tab:9} idle {idle:3.0f}% CPU | scrolling {scroll} fps")
