// Stabilisation. Images BGRA brutes sur stdin.
//   stabiliser mesurer <l> <h>                 → JSON : [dx, dy, angle] de l'image par rapport à la précédente
//   stabiliser appliquer <l> <h> <corr.json>   → images BGRA corrigées sur stdout ([dx, dy, angle, zoom] par image)
// dx et dy en pixels (x à droite, y en haut), angle en radians.
import CoreImage
import Foundation
import Vision

func echec(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments
guard args.count >= 4, let l = Int(args[2]), let h = Int(args[3]) else { echec("usage : stabiliser mesurer|appliquer <l> <h> [corrections.json]") }
let taille = l * h * 4
var tampon = Data(count: taille)

func lire() -> Bool {
    var lus = 0
    while lus < taille {
        let n = tampon.withUnsafeMutableBytes { read(0, $0.baseAddress! + lus, taille - lus) }
        if n <= 0 { return false }
        lus += n
    }
    return true
}

/// Une moitié (ou le tout) de l'image courante, copiée dans son propre tampon.
func extraire(_ x0: Int, _ largeur: Int) -> CVPixelBuffer {
    var cree: CVPixelBuffer?
    CVPixelBufferCreate(nil, largeur, h, kCVPixelFormatType_32BGRA, nil, &cree)
    let p = cree!
    CVPixelBufferLockBaseAddress(p, [])
    let ligne = CVPixelBufferGetBytesPerRow(p), base = CVPixelBufferGetBaseAddress(p)!
    tampon.withUnsafeBytes { octets in
        for y in 0..<h { memcpy(base + y * ligne, octets.baseAddress! + (y * l + x0) * 4, largeur * 4) }
    }
    CVPixelBufferUnlockBaseAddress(p, [])
    return p
}

func decalage(_ avant: CVPixelBuffer, _ apres: CVPixelBuffer) -> CGPoint {
    let demande = VNTranslationalImageRegistrationRequest(targetedCVPixelBuffer: apres)
    try? VNImageRequestHandler(cvPixelBuffer: avant).perform([demande])
    guard let t = demande.results?.first?.alignmentTransform else { return .zero }
    // La transformation ramène la nouvelle image sur l'ancienne : le contenu a bougé à l'opposé.
    return CGPoint(x: -t.tx, y: -t.ty)
}

if args[1] == "mesurer" {
    var mouvements: [[Double]] = []
    var avant: [CVPixelBuffer] = []
    let moitie = l / 2
    while lire() {
        autoreleasepool {
            let images = [extraire(0, l), extraire(0, moitie), extraire(l - moitie, moitie)]
            if avant.isEmpty { mouvements.append([0, 0, 0]) } else {
                let tout = decalage(avant[0], images[0]), g = decalage(avant[1], images[1]), d = decalage(avant[2], images[2])
                // Le roulis : les deux moitiés montent l'une plus que l'autre.
                let angle = atan2(Double(d.y - g.y), Double(l - moitie))
                mouvements.append([Double(tout.x), Double(tout.y), abs(angle) < 0.08 ? angle : 0])
            }
            avant = images
        }
    }
    FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: mouvements))
} else {
    guard args.count == 5, let brut = FileManager.default.contents(atPath: args[4]),
          let corrections = try? JSONSerialization.jsonObject(with: brut) as? [[Double]], !corrections.isEmpty else { echec("corrections illisibles") }
    // Sans espace de travail, les valeurs des pixels passent telles quelles.
    let contexte = CIContext(options: [.workingColorSpace: NSNull(), .outputColorSpace: NSNull()])
    let cadre = CGRect(x: 0, y: 0, width: l, height: h)
    var sortie = Data(count: taille)
    var i = 0
    while lire() {
        autoreleasepool {
            let c = corrections[min(i, corrections.count - 1)]
            let t = CGAffineTransform(translationX: CGFloat(-l) / 2, y: CGFloat(-h) / 2)
                .concatenating(CGAffineTransform(rotationAngle: CGFloat(c[2])))
                .concatenating(CGAffineTransform(scaleX: CGFloat(c[3]), y: CGFloat(c[3])))
                .concatenating(CGAffineTransform(translationX: CGFloat(l) / 2 + CGFloat(c[0]), y: CGFloat(h) / 2 + CGFloat(c[1])))
            let image = CIImage(bitmapData: tampon, bytesPerRow: l * 4, size: cadre.size, format: .BGRA8, colorSpace: nil)
                .clampedToExtent().transformed(by: t, highQualityDownsample: false).cropped(to: cadre)
            sortie.withUnsafeMutableBytes { contexte.render(image, toBitmap: $0.baseAddress!, rowBytes: l * 4, bounds: cadre, format: .BGRA8, colorSpace: nil) }
            FileHandle.standardOutput.write(sortie)
        }
        i += 1
    }
}
