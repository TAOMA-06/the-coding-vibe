-- Pass identifiers as Apple event arguments, never as executable script text.
on controlMusic(actionName, filePath)
    if actionName is not "start" and application "Music" is not running then return "ended"
    set targetTrack to my resolveTrack(filePath)
    tell application "Music"
        if actionName is "start" then
            play targetTrack with once
            repeat 80 times
                if my ownsTrack(targetTrack) and player state is playing and player position > 0 then
                    return "started"
                end if
                delay 0.1
            end repeat
            if my ownsTrack(targetTrack) then stop
            error "Music did not start this track. Check authorization or network access in the Music app."
        end if
        if player state is stopped then return "ended"
        if not my ownsTrack(targetTrack) then return "detached"
        if actionName is "stop" then stop
        if actionName is "pause" then pause
        if actionName is "resume" then play
        return "owned"
    end tell
end controlMusic

on resolveTrack(filePath)
    if filePath starts with "apple-music://" then
        set AppleScript's text item delimiters to "/"
        set parts to text items of (text 15 thru -1 of filePath)
        set AppleScript's text item delimiters to ""
        set playlistId to item 1 of parts
        set trackId to item 2 of parts
        tell application "Music"
            set sourcePlaylist to first item of (user playlists whose persistent ID is playlistId)
            return first item of (tracks of sourcePlaylist whose persistent ID is trackId)
        end tell
    end if
    return POSIX file filePath as alias
end resolveTrack

on ownsTrack(targetTrack)
    tell application "Music"
        try
            return persistent ID of current track is persistent ID of targetTrack
        on error
            return false
        end try
    end tell
end ownsTrack
