// Run with swift Tests/GenerateIcon.swift from the PaperReader directory.
import AppKit
import CoreText

func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: r / 255, green: g / 255, blue: b / 255, alpha: a)
}

func renderIcon(pixels: Int) -> Data {
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    let canvas = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8,
        bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let scale = CGFloat(pixels) / 1024
    canvas.scaleBy(x: scale, y: scale)
    let teal = rgb(18, 104, 95)
    let ivory = rgb(255, 251, 234)
    let small = pixels <= 32
    let box = CGRect(x: 100, y: 100, width: 824, height: 824)
    let base = CGPath(roundedRect: box, cornerWidth: 185, cornerHeight: 185, transform: nil)
    canvas.saveGState()
    canvas.setShadow(offset: CGSize(width: 0, height: -12 * scale), blur: 22 * scale,
                     color: rgb(5, 36, 36, 0.26))
    canvas.addPath(base)
    canvas.setFillColor(teal)
    canvas.fillPath()
    canvas.restoreGState()

    canvas.saveGState()
    canvas.addPath(base)
    canvas.clip()
    let gradient = CGGradient(colorsSpace: space,
        colors: [rgb(36, 139, 123), teal, rgb(9, 72, 70)] as CFArray, locations: [0, 0.55, 1])!
    canvas.drawLinearGradient(gradient, start: CGPoint(x: 325, y: 924), end: CGPoint(x: 699, y: 100),
                              options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    canvas.addPath(base)
    canvas.setStrokeColor(rgb(255, 255, 248, 0.18))
    canvas.setLineWidth(9)
    canvas.strokePath()
    canvas.restoreGState()

    func page(center x: CGFloat, letter: String, font: String, size: CGFloat) {
        let half: CGFloat = 148
        let paper = CGRect(x: x - half, y: 292, width: 2 * half, height: 440)
        let fold: CGFloat = small ? 0 : 76
        let corner = CGPoint(x: paper.maxX - fold, y: paper.maxY - fold)
        let outline = CGMutablePath()
        outline.move(to: CGPoint(x: paper.minX, y: paper.midY))
        outline.addArc(tangent1End: CGPoint(x: paper.minX, y: paper.maxY),
                       tangent2End: CGPoint(x: x, y: paper.maxY), radius: 32)
        outline.addLine(to: CGPoint(x: corner.x, y: paper.maxY))
        outline.addLine(to: CGPoint(x: paper.maxX, y: corner.y))
        outline.addArc(tangent1End: CGPoint(x: paper.maxX, y: paper.minY),
                       tangent2End: CGPoint(x: x, y: paper.minY), radius: 32)
        outline.addArc(tangent1End: CGPoint(x: paper.minX, y: paper.minY),
                       tangent2End: CGPoint(x: paper.minX, y: paper.midY), radius: 32)
        outline.closeSubpath()
        canvas.saveGState()
        canvas.setShadow(offset: CGSize(width: 0, height: -12 * scale), blur: 16 * scale,
                         color: rgb(7, 40, 37, 0.28))
        canvas.addPath(outline)
        canvas.setFillColor(ivory)
        canvas.fillPath()
        canvas.restoreGState()

        if !small {
            canvas.move(to: CGPoint(x: corner.x, y: paper.maxY))
            canvas.addArc(tangent1End: corner, tangent2End: CGPoint(x: paper.maxX, y: corner.y), radius: 24)
            canvas.addLine(to: CGPoint(x: paper.maxX, y: corner.y))
            canvas.closePath()
            canvas.setFillColor(rgb(162, 213, 196))
            canvas.fillPath()
            canvas.setStrokeColor(rgb(79, 149, 134))
            canvas.setLineCap(.round)
            canvas.setLineWidth(19)
            for (y, end) in [(420, 89), (367, 22)] {
                canvas.move(to: CGPoint(x: x - 89, y: CGFloat(y)))
                canvas.addLine(to: CGPoint(x: x + CGFloat(end), y: CGFloat(y)))
            }
            canvas.strokePath()
        }

        let face = CTFontCreateWithName(font as CFString, small ? size * 1.18 : size, nil)
        let title = NSAttributedString(string: letter, attributes: [
            NSAttributedString.Key(kCTFontAttributeName as String): face,
            NSAttributedString.Key(kCTForegroundColorAttributeName as String): teal
        ])
        let line = CTLineCreateWithAttributedString(title)
        let ink = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
        canvas.textPosition = CGPoint(x: x - ink.midX, y: (small ? 512 : 556) - ink.midY)
        CTLineDraw(line, canvas)
    }
    page(center: 340, letter: "A", font: "Georgia-Bold", size: 216)
    page(center: 684, letter: "가", font: "AppleSDGothicNeo-Bold", size: 205)
    return NSBitmapImageRep(cgImage: canvas.makeImage()!).representation(using: .png, properties: [:])!
}

let files = FileManager.default
let iconset = files.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".iconset")
try files.createDirectory(at: iconset, withIntermediateDirectories: false)
defer { try? files.removeItem(at: iconset) }
for points in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let suffix = scale == 2 ? "@2x" : ""
        let name = "icon_\(points)x\(points)\(suffix).png"
        try renderIcon(pixels: points * scale).write(to: iconset.appendingPathComponent(name))
    }
}
let output = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    .deletingLastPathComponent().appendingPathComponent("Resources/AppIcon.icns")
let tool = Process()
tool.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
tool.arguments = ["-c", "icns", "-o", output.path, iconset.path]
try tool.run()
tool.waitUntilExit()
precondition(tool.terminationStatus == 0, "iconutil failed")
print(output.path)
