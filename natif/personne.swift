// Isole les personnes dans une suite d'images avec Apple Vision (qualité précise) : aucun modèle à télécharger.
// Usage : personne <largeur> <hauteur>, images BGRA brutes sur l'entrée, mêmes images avec la transparence en sortie.
// Les couleurs ne sont jamais touchées. Bilan JSON sur l'erreur standard : {"images":n,"vides":n}.
import Accelerate
import CoreVideo
import Foundation
import Vision

func echec(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 3, let largeur = Int(args[1]), let hauteur = Int(args[2]), largeur > 0, hauteur > 0
else { echec("Usage : personne <largeur> <hauteur>") }

let n = largeur * hauteur
var pixels = [UInt8](repeating: 0, count: n * 4)
var tampon: CVPixelBuffer?
CVPixelBufferCreate(nil, largeur, hauteur, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &tampon)
guard let image = tampon else { echec("Mémoire insuffisante") }

// La même requête et le même gestionnaire de séquence : Vision s'appuie sur les images précédentes.
let requete = VNGeneratePersonSegmentationRequest()
requete.qualityLevel = .accurate
requete.outputPixelFormat = kCVPixelFormatType_OneComponent8
let sequence = VNSequenceRequestHandler()

// Bord adouci mais resserré, et rentré d’un cheveu pour ne pas emporter de liseré du fond.
let courbe: [Float] = (0...255).map { v in
    let p = min(1, max(0, (Float(v) / 255 - 0.2) / 0.72))
    return 255 * p * p * (3 - 2 * p)
}

var masque = [UInt8](repeating: 0, count: n)
var lisse = [Float](repeating: 0, count: n)
var luminance = [UInt8](repeating: 0, count: n)
var images = 0, vides = 0

while fread(&pixels, 1, pixels.count, stdin) == pixels.count {
    autoreleasepool {
        CVPixelBufferLockBaseAddress(image, [])
        let base = CVPixelBufferGetBaseAddress(image)!
        let pas = CVPixelBufferGetBytesPerRow(image)
        pixels.withUnsafeBytes { p in
            for y in 0..<hauteur { memcpy(base + y * pas, p.baseAddress! + y * largeur * 4, largeur * 4) }
        }
        CVPixelBufferUnlockBaseAddress(image, [])
        do {
            try sequence.perform([requete], on: image)
        } catch {
            echec("Détourage impossible : \(error.localizedDescription)")
        }
        guard let brut = requete.results?.first?.pixelBuffer else { echec("Vision n'a rendu aucun masque") }

        CVPixelBufferLockBaseAddress(brut, .readOnly)
        var source = vImage_Buffer(
            data: CVPixelBufferGetBaseAddress(brut), height: vImagePixelCount(CVPixelBufferGetHeight(brut)),
            width: vImagePixelCount(CVPixelBufferGetWidth(brut)), rowBytes: CVPixelBufferGetBytesPerRow(brut))
        masque.withUnsafeMutableBytes { m in
            var cible = vImage_Buffer(data: m.baseAddress, height: vImagePixelCount(hauteur), width: vImagePixelCount(largeur), rowBytes: largeur)
            _ = vImageScale_Planar8(&source, &cible, nil, vImage_Flags(kvImageHighQualityResampling))
        }
        CVPixelBufferUnlockBaseAddress(brut, .readOnly)

        // Stabilité : là où l'image n'a pas bougé, le masque est moyenné avec le précédent ; là où elle bouge,
        // il suit immédiatement, sans traîne.
        var pleins = 0
        pixels.withUnsafeMutableBufferPointer { p in
            for i in 0..<n {
                let y = UInt8((Int(p[4 * i]) * 29 + Int(p[4 * i + 1]) * 150 + Int(p[4 * i + 2]) * 77) >> 8)
                let neuf = Float(masque[i])
                var poids: Float = 1
                if images > 0 { poids = min(1, 0.35 + max(0, Float(abs(Int(y) - Int(luminance[i]))) - 4) / 20) }
                lisse[i] += poids * (neuf - lisse[i])
                luminance[i] = y
                let a = courbe[Int(lisse[i] + 0.5)]
                if a > 127 { pleins += 1 }
                p[4 * i + 3] = UInt8(a + 0.5)
            }
        }
        if pleins < n / 500 { vides += 1 }
    }
    if fwrite(pixels, 1, pixels.count, stdout) != pixels.count { echec("Écriture interrompue") }
    images += 1
}
FileHandle.standardError.write("{\"images\":\(images),\"vides\":\(vides)}\n".data(using: .utf8)!)
