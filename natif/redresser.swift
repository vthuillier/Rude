// Photo en PNG droit : orientation appliquée, couleurs en sRGB, HEIC et RAW compris.
// Usage : redresser <entrée> <sortie.png>
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

func echec(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 3 else { echec("usage : redresser <entrée> <sortie.png>") }
guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, nil),
      let infos = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let largeur = infos[kCGImagePropertyPixelWidth] as? Int,
      let hauteur = infos[kCGImagePropertyPixelHeight] as? Int else { echec("image illisible : \(args[1])") }
let options: [CFString: Any] = [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: min(max(largeur, hauteur), 8192),
]
guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { echec("décodage impossible : \(args[1])") }
let alpha = ![.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
let forme = alpha ? CGImageAlphaInfo.premultipliedLast.rawValue : CGImageAlphaInfo.noneSkipLast.rawValue
guard let contexte = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0,
                               space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: forme) else { echec("mémoire insuffisante") }
contexte.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
guard let droite = contexte.makeImage(),
      let sortie = CGImageDestinationCreateWithURL(URL(fileURLWithPath: args[2]) as CFURL, UTType.png.identifier as CFString, 1, nil) else { echec("écriture impossible") }
CGImageDestinationAddImage(sortie, droite, nil)
guard CGImageDestinationFinalize(sortie) else { echec("écriture impossible : \(args[2])") }
