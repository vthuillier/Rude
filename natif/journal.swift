// Courbe « log » d'une vidéo (Apple Log des iPhone), que ffprobe ne montre pas.
// Usage : journal <fichier> ; écrit l'identifiant de la courbe, ou rien.
import AVFoundation

guard CommandLine.arguments.count == 2 else { exit(1) }
let fichier = AVURLAsset(url: URL(fileURLWithPath: CommandLine.arguments[1]))
for piste in try await fichier.loadTracks(withMediaType: .video) {
    for f in try await piste.load(.formatDescriptions) {
        let lu = CMFormatDescriptionGetExtension(f, extensionKey: "LogTransferFunction" as CFString)
        if let courbe = lu as? String { print(courbe) }
    }
}
