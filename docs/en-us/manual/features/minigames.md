# Galactic Bazaar

## Story auction (Windows desktop)

On Windows, select **Galactic Bazaar** just below **Assist** in the sidebar, then choose **Story auction**. It has its own start and pause controls, independent of the master toggle and `F9`.

To prepare stories with your own AI tool, expand **Sample prompt for Chinese stories** to preview it or select **Copy prompt** directly. Send the prompt in your AI chat, then send a theme and optional style such as “funny sea fish”. The prompt asks for 50 short Chinese reactions of 10–16 characters each, including punctuation. This is a suggestion for the AI. Imported lines are never truncated. Review the results and paste them into the story list. The assistant only copies the prompt and does not connect to an AI service.

### Manual copy (default)

1. Paste your stories, one per line. Blank lines are skipped. Order and duplicates are preserved. You can edit the list before starting.
2. Choose a shortcut and click **Start**. With the game in front, press `Ctrl+F7` (default) once to copy the next story to the Windows clipboard. The assistant checks the foreground window only. It cannot identify the activity or the input field. Save anything you need from the clipboard first.
3. Check the two-second progress and story preview, paste with `Ctrl+V`, review and submit manually. Pasting again keeps the same story. The preview can be disabled and may be hidden in exclusive fullscreen.
4. Closing the panel or switching pages keeps your list and any active session. Check progress on the **Story auction** row under **Galactic Bazaar**. Select it again to copy the current story or go back one. Pause to change the shortcut. Copying the last story releases the shortcut. **End and clear** removes the list and leaves the last copied text on the clipboard.

The app keeps stories in memory for this session only. You control Windows clipboard history and cross-device sync.

### Auto-paste and send (experimental)

1. Review your list and enable **Auto-paste and send**. Solo turns default to 2–3 seconds and free discussion to 3–5 seconds. For each stage, choose a minimum and maximum between 0.5 and 60 seconds. Equal values give a fixed delay. Otherwise a new random delay is drawn after each message. Detection, pasting and game response add time. Very short intervals (such as below 2 seconds) may trigger in-game anti-spam or chat mute restrictions.
2. Click **Arm auto-send**, return to the game, leave the input field empty and press the shortcut once (default `Ctrl+F7`). Screen checks start only after the shortcut. Avoid using the mouse and keyboard during sending.
3. The assistant detects the timer and uses local OCR to read the skip button and input hint (currently adapted for Chinese game UI only). It waits during other turns and transitions. Solo timing applies even when playing alone. Free discussion continues from the same list. Expand **Detection regions** to check the timer and input positions on a diagram. Scaling or obstructions may affect detection.
4. The assistant clicks the empty field, checks the turn, copies the line and presses `Ctrl+V`. It waits for text in two consecutive frames before pressing Enter. Each line, including the last, counts only after two consecutive frames show an empty field. This cannot confirm server delivery. Respect in-game chat rules and other players.
5. Press the shortcut again or click **Pause** to stop. Closing the panel keeps it running. Switching away from the game, prolonged loss of the timer, a clipboard replacement, an unconfirmed paste or the five-minute limit stops the run. The list never loops.
6. If a line needs confirmation, check the in-game chat. Choose **Mark as sent** if it appeared or **Keep for retry** if it did not. Neither choice resends automatically. Clear the field before arming again and pressing the shortcut.
