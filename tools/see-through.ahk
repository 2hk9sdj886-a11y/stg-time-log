; See-through windows (for the Time Log pop-out, or any window)
; AutoHotkey v2
;
;   Ctrl+Alt+T            Point at a window and press: it turns see-through and stays on top.
;                         Press again over the same window to turn it back to normal.
;   Ctrl+Alt+Scroll       Over a see-through window: scroll up = more solid, down = more clear.
;
; A see-through window turns solid while the mouse is over it, so it's easy to click,
; then fades back when the mouse leaves.
; To quit: right-click the green "H" icon in the taskbar tray, then Exit.

#Requires AutoHotkey v2.0
#SingleInstance Force

DEFAULT_LEVEL := 170        ; 0 = invisible, 255 = solid (170 is about 65%)
managed := Map()            ; window id -> {level, wasOnTop}

^!t:: {
    MouseGetPos(, , &id)
    if !id
        return
    if managed.Has(id) {
        info := managed[id]
        try WinSetTransparent("Off", id)
        if !info.wasOnTop
            try WinSetAlwaysOnTop(0, id)
        managed.Delete(id)
        Tip("Back to normal")
    } else {
        wasOnTop := (WinGetExStyle(id) & 0x8) != 0
        managed[id] := {level: DEFAULT_LEVEL, wasOnTop: wasOnTop}
        try WinSetAlwaysOnTop(1, id)
        try WinSetTransparent(DEFAULT_LEVEL, id)
        Tip("See-through on")
    }
}

^!WheelUp::Adjust(20)
^!WheelDown::Adjust(-20)

Adjust(step) {
    MouseGetPos(, , &id)
    if !managed.Has(id)
        return
    info := managed[id]
    info.level := Max(40, Min(255, info.level + step))
    try WinSetTransparent(info.level, id)
    Tip(Round(info.level / 255 * 100) "% solid")
}

; Solid while the mouse is over a see-through window; fade back when it leaves.
hovered := 0
SetTimer(CheckHover, 150)
CheckHover() {
    global hovered
    MouseGetPos(, , &id)
    if (id = hovered)
        return
    if hovered && managed.Has(hovered)
        try WinSetTransparent(managed[hovered].level, hovered)
    for wid in managed.Clone()
        if !WinExist("ahk_id " wid)
            managed.Delete(wid)
    hovered := id
    if managed.Has(id)
        try WinSetTransparent(255, id)
}

Tip(text) {
    ToolTip(text)
    SetTimer(() => ToolTip(), -1200)
}
