import AppKit
import Foundation

guard CommandLine.arguments.count == 3 else {
    throw NSError(domain: "border_sheet", code: 1, userInfo: [
        NSLocalizedDescriptionKey: "Usage: swift border_sheet.swift PROOF_DIRECTORY OUTPUT.png"
    ])
}
let directory = URL(fileURLWithPath: CommandLine.arguments[1])
let output = URL(fileURLWithPath: CommandLine.arguments[2])
let width = 828
let height = 1260
let bitmap = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height, bitsPerSample: 8,
    samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
    bytesPerRow: 0, bitsPerPixel: 0
)!
let context = NSGraphicsContext(bitmapImageRep: bitmap)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = context
NSColor(white: 0.98, alpha: 1).setFill()
NSRect(x: 0, y: 0, width: width, height: height).fill()
context.imageInterpolation = .high

let proofs = [
    ("double-ring.png", "Double ring"),
    ("pearled.png", "Beaded rim"),
    ("twisted-cord.png", "Twisted cord"),
]
for (index, (filename, title)) in proofs.enumerated() {
    let base = (proofs.count - index - 1) * 420
    let label = NSAttributedString(string: title, attributes: [
        .font: NSFont.systemFont(ofSize: 32, weight: .medium),
        .foregroundColor: NSColor(white: 0.14, alpha: 1),
    ])
    label.draw(at: NSPoint(x: 16, y: base + 369))

    let url = directory.appendingPathComponent(filename)
    guard let image = NSImage(contentsOf: url) else {
        throw CocoaError(.fileReadCorruptFile, userInfo: [NSURLErrorKey: url])
    }
    image.size = NSSize(width: 960, height: 960)
    image.draw(
        in: NSRect(x: 16, y: base + 10, width: 352, height: 352),
        from: NSRect(origin: .zero, size: image.size), operation: .copy, fraction: 1
    )
    image.draw(
        in: NSRect(x: 380, y: base + 10, width: 432, height: 352),
        from: NSRect(x: 514, y: 69, width: 356.4, height: 290.4), operation: .copy,
        fraction: 1
    )
}
NSGraphicsContext.restoreGraphicsState()
try bitmap.representation(using: .png, properties: [:])!.write(to: output)
