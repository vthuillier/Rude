// Détoure le sujet d'une image avec Apple Vision : aucun modèle à télécharger.
// Usage : detourer <entrée> <sortie.png>
import AppKit
import CoreImage
import Vision

func echec(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 3 else { echec("Usage : detourer <entrée> <sortie.png>") }
guard let image = CIImage(contentsOf: URL(fileURLWithPath: args[1]), options: [.applyOrientationProperty: true]) else { echec("Image illisible : \(args[1])") }

let requete = VNGenerateForegroundInstanceMaskRequest()
let analyse = VNImageRequestHandler(ciImage: image)
do {
    try analyse.perform([requete])
    guard let resultat = requete.results?.first else { echec("Aucun sujet détecté dans l'image") }
    let tampon = try resultat.generateMaskedImage(
        ofInstances: resultat.allInstances, from: analyse, croppedToInstancesExtent: false)
    let detoure = CIImage(cvPixelBuffer: tampon)
    try CIContext().writePNGRepresentation(
        of: detoure, to: URL(fileURLWithPath: args[2]), format: .RGBA8,
        colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
} catch {
    echec("Détourage impossible : \(error.localizedDescription)")
}
