#!/bin/bash
# Plays the triage alert. The triage skill runs this when a check finds a new issue.
#
# Own sound: save a clip as ~/.claude/triage/alert.<ext> (mp3, m4a, wav, or aiff).
# Without a clip, or when the clip cannot play, a system sound plays.
# A clip stops after 10 seconds, so a long file does not hold the check.

for clip in "$HOME"/.claude/triage/alert.*; do
  afplay -t 10 "$clip" 2>/dev/null && exit 0
done
afplay /System/Library/Sounds/Sosumi.aiff
