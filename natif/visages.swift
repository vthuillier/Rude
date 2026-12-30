// Repère les visages avec Apple Vision, image par image ; le suivi du visage principal se fait dans src/montage/visages.ts.
// Usage : visages <largeur> <hauteur> <mesures par seconde>, images BGRA brutes sur l'entrée.
// Sortie : [{"t":0,"visages":[{"x":…,"y":…,"largeur":…,"hauteur":…,"confiance":…}]}], centres et tailles en fractions de l'image.
import CoreVideo
import Foundation
import Vision

func echec(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 4, let largeur = Int(args[1]), let hauteur = Int(args[2]), let cadence = Double(args[3]), largeur > 0, hauteur > 0, cadence > 0
else { echec("Usage : visages <largeur> <hauteur> <mesures par seconde>") }

var tampon: CVPixelBuffer?
CVPixelBufferCreate(nil, largeur, hauteur, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &tampon)
guard let image = tampon else { echec("Mémoire insuffisante") }

var ligne = [UInt8](repeating: 0, count: largeur * 4)
/// Remplit le tampon ligne par ligne ; faux à la fin du flux.
func lire() -> Bool {
    CVPixelBufferLockBaseAddress(image, [])
    defer { CVPixelBufferUnlockBaseAddress(image, []) }
    let base = CVPixelBufferGetBaseAddress(image)!
    let pas = CVPixelBufferGetBytesPerRow(image)
    for y in 0..<hauteur {
        if fread(&ligne, 1, ligne.count, stdin) != ligne.count { return false }
        memcpy(base + y * pas, ligne, ligne.count)
    }
    return true
}

var mesures: [[String: Any]] = []
let requete = VNDetectFaceRectanglesRequest()
var rang = 0
while lire() {
    autoreleasepool {
        do {
            try VNImageRequestHandler(cvPixelBuffer: image).perform([requete])
        } catch {
            echec("Détection impossible : \(error.localizedDescription)")
        }
        let visages: [[String: Double]] = (requete.results ?? []).map { v in
            let b = v.boundingBox // origine en bas à gauche
            return ["x": Double(b.midX), "y": 1 - Double(b.midY), "largeur": Double(b.width), "hauteur": Double(b.height), "confiance": Double(v.confidence)]
        }
        mesures.append(["t": Double(rang) / cadence, "visages": visages])
    }
    rang += 1
}
FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: mesures))
