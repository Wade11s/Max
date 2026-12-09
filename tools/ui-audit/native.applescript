-- Read-only probe of macOS Mail, Notes, Reminders: sidebar selection, list keyboard movement, Undo menu.
-- Rerun: osascript tools/ui-audit/native.applescript
-- Presses only arrow keys in list views and reads the accessibility tree and Edit menu. Creates and deletes nothing.
on probe(appName)
	set out to "== " & appName & linefeed
	try
		tell application appName to activate
		delay 2
		tell application "System Events" to tell process appName
			set frontmost to true
			set w to window 1
			set out to out & "window: " & (name of w) & linefeed
			set outs to (every outline of every scroll area of every splitter group of w)
			set tbls to (every table of every scroll area of every splitter group of w)
			set out to out & "outlines/tables found: " & (count of (item 1 of outs)) & "/" & (count of (item 1 of tbls)) & linefeed
			try
				set editItems to name of every menu item of menu "Edit" of menu bar item "Edit" of menu bar 1
				set out to out & "Edit menu: " & (items 1 thru 4 of editItems as string) & linefeed
			end try
		end tell
		repeat with k in {125, 125, 126}
			tell application "System Events" to key code k
			delay 0.4
			tell application "System Events" to tell process appName
				try
					set f to value of attribute "AXFocusedUIElement"
					set r to role of f
					set sel to ""
					try
						set sr to value of attribute "AXSelectedRows" of f
						set sel to (count of sr) as string
					end try
					set out to out & "key " & k & ": focused role " & r & ", selected rows " & sel & linefeed
				end try
			end tell
		end repeat
	on error e
		set out to out & "error: " & e & linefeed
	end try
	return out
end probe
return probe("Mail") & probe("Notes") & probe("Reminders")
