#!/usr/bin/env python3
"""Prints what dfu-util 0.11 prints while flashing an STM32 keyboard, for the simulated keyboard.
A second argument "fail" makes it break off half way, like a cable dropping out."""
import os, sys, time

size = os.path.getsize(sys.argv[1])
fail = sys.argv[2:] == ["fail"]
out = sys.stdout
out.write("dfu-util 0.11\n\nOpening DFU capable USB device...\nDevice ID 0483:df11\nDevice DFU version 011a\n"
          "Claiming USB DFU Interface...\nSetting Alternate Interface #0 ...\nDetermining device status...\n"
          "DFU state(2) = dfuIDLE, status(0) = No error condition is present\nDFU mode device DFU version 011a\n"
          "Device returned transfer size 2048\nDfuSe interface name: \"Internal Flash  \"\n"
          f"Downloading element to address = 0x08000000, size = {size}\n")
for phase, steps in (("Erase   ", 10), ("Download", 20)):
    for i in range(steps + 1):
        pct = i * 100 // steps
        bar = "=" * (pct // 4)
        out.write(f"\r{phase}\t[{bar:<25}] {pct:3d}% {size * pct // 100:12d} bytes")
        out.flush()
        time.sleep(0.05)
        if fail and phase == "Download" and pct >= 50:
            out.write("\nError during download get_status\n")
            sys.exit(74)
    out.write(f"\n{phase.strip()}    done.\n" if phase.startswith("Erase") else "\nDownload done.\n")
out.write("File downloaded successfully\nSubmitting leave request...\nTransitioning to dfuMANIFEST state\n"
          "Error during download get_status\n")
sys.exit(74)
