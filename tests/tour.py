# Screenshots of every tab, a dialog and a toast (for checking the look). Keeps them with TASTER_SHOTS=dir.
sleep(1.5)
for tab in ["keymap", "lighting", "macros", "tester", "settings", "firmware"]:
    ev(f"showTab('{tab}')"); sleep(1.2)
    shot("tour_" + tab)
ev("showTab('keymap')"); sleep(0.8)
ev("document.querySelectorAll('#board .key')[20].click()"); sleep(0.4)
shot("tour_keymap_selected")
ev("toast('Backup saved to your Downloads folder.')"); sleep(0.3)
shot("tour_toast")
ev("confirmBox('Reset keymap?', 'All layers and knob actions go back to the factory default.', 'Reset keymap', 'danger'), 0"); sleep(0.5)
shot("tour_modal")
print("lensed:", ev("document.querySelectorAll('[data-lens]').length"), "| filters:", ev("document.querySelectorAll('svg filter').length"))
