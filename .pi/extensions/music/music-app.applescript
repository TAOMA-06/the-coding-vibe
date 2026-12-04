-- Pass paths as Apple event arguments, never as executable script text.
on controlMusic(actionName, filePath)
    if actionName is not "start" and application "Music" is not running then return "ended"
    set targetFile to POSIX file filePath
    tell application "Music"
        if actionName is "start" then
            set targetFile to targetFile as alias
            play targetFile with once
            -- Music opens a download asynchronously. Do not acknowledge the old track
            -- or the brief paused/zero-position state while authorization is pending.
            repeat 80 times
                if my ownsTrack(targetFile) and player state is playing then
                    if player position > 0 then return "started"
                end if
                delay 0.1
            end repeat
            if my ownsTrack(targetFile) then stop
            error "Music did not start this download. Check authorization in the Music app."
        end if
        if player state is stopped then return "ended"
        if not my ownsTrack(targetFile) then return "detached"
        if actionName is "stop" then stop
        if actionName is "pause" then pause
        if actionName is "resume" then play
        return "owned"
    end tell
end controlMusic

on ownsTrack(targetFile)
    tell application "Music"
        try
            set currentFile to (get location of current track)
            if currentFile is missing value then return false
            return (currentFile as alias) = (targetFile as alias)
        on error errText number errCode
            -- Music may not have a current track/location yet, or it may be a stream.
            if errCode is in {-1728, -1700} then return false
            error errText number errCode
        end try
    end tell
end ownsTrack
