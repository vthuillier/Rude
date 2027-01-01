// Essai : un ProRes étiqueté Apple Log, comme un iPhone. Usage : ecrire-log <sortie.mov> <largeur> <hauteur> [images]
// Entrée : une image 4:2:2 10 bits, plan Y puis plan CbCr entrelacé (valeurs 0 à 1023 sur 16 bits).
import AVFoundation

let args = CommandLine.arguments
let largeur = Int(args[2])!, hauteur = Int(args[3])!
let image = FileHandle.standardInput.readDataToEndOfFile()
let ecrivain = try AVAssetWriter(outputURL: URL(fileURLWithPath: args[1]), fileType: .mov)
let entree = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.proRes422HQ, AVVideoWidthKey: largeur, AVVideoHeightKey: hauteur])
let format = kCVPixelFormatType_422YpCbCr10BiPlanarVideoRange
let adapteur = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: entree, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: format])
ecrivain.add(entree)
_ = ecrivain.startWriting()
ecrivain.startSession(atSourceTime: .zero)
for i in 0..<6 {
    var tampon: CVPixelBuffer?
    CVPixelBufferCreate(nil, largeur, hauteur, format, nil, &tampon)
    let b = tampon!
    CVBufferSetAttachment(b, kCVImageBufferLogTransferFunctionKey, kCVImageBufferLogTransferFunction_AppleLog, .shouldPropagate)
    CVBufferSetAttachment(b, kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_2020, .shouldPropagate)
    CVBufferSetAttachment(b, kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_2020, .shouldPropagate)
    CVPixelBufferLockBaseAddress(b, [])
    image.withUnsafeBytes { (octets: UnsafeRawBufferPointer) in
        for plan in 0..<2 {
            let base = CVPixelBufferGetBaseAddressOfPlane(b, plan)!
            let pas = CVPixelBufferGetBytesPerRowOfPlane(b, plan)
            for y in 0..<hauteur {
                let ligne = (base + y * pas).assumingMemoryBound(to: UInt16.self)
                for x in 0..<largeur { ligne[x] = octets.loadUnaligned(fromByteOffset: 2 * ((plan * hauteur + y) * largeur + x), as: UInt16.self) << 6 }
            }
        }
    }
    CVPixelBufferUnlockBaseAddress(b, [])
    while !entree.isReadyForMoreMediaData { usleep(1000) }
    _ = adapteur.append(b, withPresentationTime: CMTime(value: Int64(i), timescale: 30))
}
entree.markAsFinished()
await ecrivain.finishWriting()
exit(ecrivain.status == .completed ? 0 : 1)
