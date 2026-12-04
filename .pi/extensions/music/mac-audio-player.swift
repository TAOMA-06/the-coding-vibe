import AVFoundation
import Foundation

private struct Command: Decodable {
    let id: String?
    let cmd: String
    let file: String?
    let fadeMs: Int?
}

private final class PlaybackDelegate: NSObject, AVAudioPlayerDelegate {
    let id: String
    let ended: (String, Bool) -> Void
    let failed: (String, String) -> Void

    init(id: String, ended: @escaping (String, Bool) -> Void, failed: @escaping (String, String) -> Void) {
        self.id = id
        self.ended = ended
        self.failed = failed
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        ended(id, flag)
    }

    func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        failed(id, error?.localizedDescription ?? "Audio decode failed")
    }
}

private struct Playback {
    let player: AVAudioPlayer
    let delegate: PlaybackDelegate
}

private var playbacks: [String: Playback] = [:]
private var stdinBuffer = Data()

private func emit(_ value: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: value),
          let line = String(data: data, encoding: .utf8) else { return }
    FileHandle.standardOutput.write(Data((line + "\n").utf8))
}

private func stopAll() {
    let current = playbacks.values.map(\.player)
    playbacks.removeAll()
    current.forEach { $0.stop() }
}

private func load(_ command: Command) -> Playback? {
    guard let id = command.id, let file = command.file else { return nil }
    do {
        let player = try AVAudioPlayer(contentsOf: URL(fileURLWithPath: file))
        let delegate = PlaybackDelegate(
            id: id,
            ended: { id, successfully in
                DispatchQueue.main.async {
                    guard let playback = playbacks[id], playback.player === player else { return }
                    playbacks.removeValue(forKey: id)
                    if successfully {
                        emit(["id": id, "event": "ended", "successfully": true])
                    } else {
                        emit(["id": id, "event": "error", "message": "Audio playback ended unsuccessfully"])
                    }
                }
            },
            failed: { id, message in
                DispatchQueue.main.async {
                    if let playback = playbacks[id], playback.player === player {
                        playbacks.removeValue(forKey: id)
                    }
                    emit(["id": id, "event": "error", "message": message])
                }
            }
        )
        player.delegate = delegate
        player.prepareToPlay()
        return Playback(player: player, delegate: delegate)
    } catch {
        if let id = command.id {
            emit(["id": id, "event": "error", "message": error.localizedDescription])
        }
        return nil
    }
}

private func handleCommand(_ command: Command) {
    switch command.cmd {
    case "play":
        guard let id = command.id, let playback = load(command) else { return }
        stopAll()
        playback.player.volume = 1
        guard playback.player.play() else {
            emit(["id": id, "event": "error", "message": "Audio player could not start"])
            return
        }
        playbacks[id] = playback
        emit(["id": id, "event": "started"])
    case "crossfade":
        guard let id = command.id, let playback = load(command) else { return }
        let fadingOut = playbacks.map { key, value in (key, value) }
        playbacks[id] = playback
        playback.player.volume = 0
        guard playback.player.play() else {
            emit(["id": id, "event": "error", "message": "Audio player could not start"])
            return
        }
        let seconds = Double(command.fadeMs ?? 3000) / 1000.0
        fadingOut.forEach { oldId, oldPlayback in
            oldPlayback.player.setVolume(0, fadeDuration: seconds)
            DispatchQueue.main.asyncAfter(deadline: .now() + seconds) {
                guard let current = playbacks[oldId], current.player === oldPlayback.player else { return }
                playbacks.removeValue(forKey: oldId)
                current.player.stop()
            }
        }
        playback.player.setVolume(1, fadeDuration: seconds)
        emit(["id": id, "event": "crossfading", "fadeMs": command.fadeMs ?? 3000])
    case "pause":
        playbacks.values.forEach { $0.player.pause() }
        emit(["event": "paused"])
    case "resume":
        playbacks.values.forEach { $0.player.play() }
        emit(["event": "resumed"])
    case "stop":
        stopAll()
        emit(["event": "stopped"])
    case "shutdown":
        stopAll()
        exit(0)
    default:
        break
    }
}

FileHandle.standardInput.readabilityHandler = { handle in
    let data = handle.availableData
    if data.isEmpty {
        DispatchQueue.main.async { exit(0) }
        return
    }
    stdinBuffer.append(data)
    while let newline = stdinBuffer.firstIndex(of: 0x0a) {
        let line = Data(stdinBuffer[..<newline])
        stdinBuffer.removeSubrange(...newline)
        DispatchQueue.main.async {
            if let command = try? JSONDecoder().decode(Command.self, from: line) {
                handleCommand(command)
            }
        }
    }
}

RunLoop.current.run()
