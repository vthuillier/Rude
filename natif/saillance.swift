// Carte de saillance d'une image avec Apple Vision : où est le sujet. Sert à poser un texte à côté.
// Usage : saillance <largeur> <hauteur>, une image BGRA brute sur l'entrée.
// Sortie : {"largeur":68,"hauteur":68,"carte":[…]}, valeurs de 0 à 1, ligne par ligne depuis le haut.
import CoreVideo
import Foundation
import Vision

func echec(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 3, let largeur = Int(args[1]), let hauteur = Int(args[2]), largeur > 0, hauteur > 0
else { echec("Usage : saillance <largeur> <hauteur>") }

var tampon: CVPixelBuffer?
CVPixelBufferCreate(nil, largeur, hauteur, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &tampon)
guard let image = tampon else { echec("Mémoire insuffisante") }
CVPixelBufferLockBaseAddress(image, [])
var ligne = [UInt8](repeating: 0, count: largeur * 4)
for y in 0..<hauteur {
    if fread(&ligne, 1, ligne.count, stdin) != ligne.count { echec("Image incomplète") }
    memcpy(CVPixelBufferGetBaseAddress(image)! + y * CVPixelBufferGetBytesPerRow(image), ligne, ligne.count)
}
CVPixelBufferUnlockBaseAddress(image, [])

// L'objet (ce qui se détache) et l'attention (où va le regard) se complètent : on garde le plus fort des deux.
let requetes = [VNGenerateObjectnessBasedSaliencyImageRequest(), VNGenerateAttentionBasedSaliencyImageRequest()] as [VNImageBasedRequest]
do { try VNImageRequestHandler(cvPixelBuffer: image).perform(requetes) } catch { echec("Saillance impossible : \(error.localizedDescription)") }

var l = 0, h = 0
var carte: [Double] = []
for requete in requetes {
    guard let vue = (requete.results?.first as? VNSaliencyImageObservation)?.pixelBuffer else { continue }
    CVPixelBufferLockBaseAddress(vue, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(vue, .readOnly) }
    if carte.isEmpty {
        l = CVPixelBufferGetWidth(vue)
        h = CVPixelBufferGetHeight(vue)
        carte = Array(repeating: 0, count: l * h)
    }
    guard CVPixelBufferGetWidth(vue) == l, CVPixelBufferGetHeight(vue) == h else { continue }
    let base = CVPixelBufferGetBaseAddress(vue)!
    for y in 0..<h {
        let valeurs = (base + y * CVPixelBufferGetBytesPerRow(vue)).assumingMemoryBound(to: Float32.self)
        for x in 0..<l { carte[y * l + x] = max(carte[y * l + x], Double(valeurs[x])) }
    }
}
FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: ["largeur": l, "hauteur": h, "carte": carte]))
