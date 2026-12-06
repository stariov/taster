# Firmware wizard against the simulated keyboard: file checks, backup, update mode, install, settings back.
# Run with TASTER_FAKE_VERSION=0x0103 TASTER_FAKE_PROTOCOL=10 (old firmware); after the simulated flash the
# keyboard reports the file's version and protocol 11. FW_REAL=path also checks a real file against the library.
import os, struct
sleep(1.2)

def fake_bin(vid, pid, bcd, name="Keychron Q3"):
    """A tiny STM32-looking image with a USB device descriptor and string descriptors, like a QMK build."""
    img = bytearray(4096)
    img[0:8] = struct.pack("<II", 0x20010000, 0x08000201)
    d = bytes([0x12, 0x01, 0x00, 0x02, 0, 0, 0, 0x40]) + struct.pack("<HHH", vid, pid, bcd) + bytes([1, 2, 0, 1])
    img[0x800:0x800 + 18] = d
    s = name.encode("utf-16-le")
    img[0x700:0x702 + len(s)] = bytes([len(s) + 2, 3]) + s
    return list(img)

def use(data, name):
    return ev(f"(async()=>{{ try {{ await fwUseFile(new File([new Uint8Array({data})], {name!r})); }} catch(e) {{ return 'ERR '+e.message }} "
              "const v=fwVerdict(); return v ? v.level+' | '+v.title+' | sure='+!!v.sure : 'none' })()")

def body():
    return ev("(document.querySelector('.fw-steps').innerText+' '+document.querySelector('.fw-page:not(.fw-leaving)').innerText).replace(/\\s+/g,' ').slice(0,400)")

# a key in the old (protocol 10) numbering that changes in protocol 11: MO(1) is 0x5101 in v10, 0x5221 in v11
ev("(async()=>{ await S.kb.setKey(0,0,0, KEYCODES.forKeyboard({protocol:10}).parse('MO(1)')); await S.kb.setKey(0,0,1, KEYCODES.forKeyboard({protocol:10}).parse('M3')); await loadKeyboard({definition:S.def, source:S.defSource}); })()")
sleep(0.5)
print("before:", ev("S.kc.describe(S.keymap[0][0][0]).name"), ev("S.kc.describe(S.keymap[0][0][1]).name"), "protocol", ev("S.protocol"))
ev("showTab('firmware')"); sleep(0.8)
print("choose:", body())
shot("fw_1_choose")
print("not a bin:", use([1, 2, 3] * 600, "x.bin"))
print("wrong keyboard:", use(fake_bin(0x3434, 0x0130, 0x0107, "Keychron Q5"), "q5.bin"))
print("no usb id:", use([0, 0, 1, 0x20, 1, 2, 0, 8] + [0] * 3000, "raw.bin"))
print("next enabled w/o tick:", ev("!document.querySelector('.fw-page:not(.fw-leaving) .fw-primary').disabled"))
real = os.environ.get("FW_REAL")
if real:
    print("real file:", use(list(open(real, "rb").read()), os.path.basename(real)))
    shot("fw_1_verified")
print("matching:", use(fake_bin(0x3434, 0x0121, 0x0107), "q3_v17.bin"))
shot("fw_1_file")
print("next enabled:", ev("!document.querySelector('.fw-page:not(.fw-leaving) .fw-primary').disabled"))
ev("document.querySelector('.fw-page:not(.fw-leaving) .fw-primary').click()"); sleep(1.0)
print("prepare:", body())
shot("fw_2_prepare")
ev("document.querySelector('.fw-page:not(.fw-leaving) .fw-primary').click()"); sleep(0.5)
print("mode:", body())
ev("document.querySelector('.fw-page:not(.fw-leaving) .fw-primary').click()")
sleep(0.4); print("after restart click:", ev("FW.step"), "| tabs hidden:", ev("document.querySelector('#tabs').hidden"))
for i in range(12):
    sleep(0.25)
    st = ev("FW.step + ' ' + (FW.flash ? FW.flash.state + ' ' + FW.flash.percent : '')")
    if i in (2, 5): shot(f"fw_4_flash_{i}")
    if st.startswith("done"): break
print("flash:", st)
sleep(4.5)
print("done:", body())
shot("fw_5_done")
print("protocol now:", ev("S.protocol"), "| version:", ev("fwVersion(S.dev.version)"))
ev("[...document.querySelectorAll('button')].find(b=>b.textContent==='Restore').click()"); sleep(1.5)
print("restored:", body())
print("after:", ev("S.kc.describe(S.keymap[0][0][0]).name"), ev("S.kc.describe(S.keymap[0][0][1]).name"))
shot("fw_5_restored")
ev("[...document.querySelectorAll('button')].find(b=>b.textContent==='Done').click()"); sleep(0.4)
print("finish ->", ev("S.tab"), "| tabs hidden:", ev("document.querySelector('#tabs').hidden"))
# the slide: during a step change two boxes exist for a moment, afterwards one
ev("showTab('firmware')"); sleep(0.3)
ev(f"fwUseFile(new File([new Uint8Array({fake_bin(0x3434, 0x0121, 0x0107)})], 'q3.bin'))"); sleep(0.4)
ev("document.querySelector('.fw-page:not(.fw-leaving) .fw-primary').click()"); sleep(0.15)
print("boxes mid-slide:", ev("document.querySelectorAll('.fw-stage .fw-page').length"), "| leaving:", ev("document.querySelectorAll('.fw-stage .fw-leaving').length"))
shot("fw_slide")
sleep(0.6)
print("boxes after:", ev("document.querySelectorAll('.fw-stage .fw-page').length"), "| h1:", ev("document.querySelector('.fw-page:not(.fw-leaving) h1').textContent"))
