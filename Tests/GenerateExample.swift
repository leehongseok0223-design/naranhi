// Run with swift Tests/GenerateExample.swift from the PaperReader directory.
import CoreGraphics
import CoreText
import Foundation
import PDFKit

struct Page {
    let title: String
    let sections: [(String, String)]
}

let pages = [
    Page(title: "Reading Time and Recall", sections: [
        ("Abstract", """
        How long do students spend reading before they
        can recall the main idea of a passage? We compared
        reading time and recall scores for 48 students in a
        fictional classroom study.
        """),
        ("Methods", """
        Each student read the same 600-word passage at
        their own pace. We recorded the time from the first
        sentence to the last. Students then answered ten
        questions without looking back at the text [12].
        """)
    ]),
    Page(title: "Interpreting the Scores", sections: [
        ("Results", """
        The 24 students who read for at least four minutes
        averaged 8.1 correct answers out of 10. The other
        24 students averaged 7.4. Both groups included
        students who answered every question correctly.
        """),
        ("Discussion", """
        Longer reading time was associated with higher
        recall scores, but causation was not established.
        Students chose their own pace. Prior knowledge
        of the topic may have affected both reading time
        and recall.
        """)
    ]),
    Page(title: "Recall by Reading Time", sections: [])
]

let output = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    .deletingLastPathComponent().appendingPathComponent("Resources/Example.pdf")
var bounds = CGRect(x: 0, y: 0, width: 510, height: 644)
let info = [kCGPDFContextTitle: "Reading Time and Recall (Fictional Sample)"]
let pdf = CGContext(output as CFURL, mediaBox: &bounds, info as CFDictionary)!
let ink = CGColor(srgbRed: 0.09, green: 0.16, blue: 0.24, alpha: 1)
let teal = CGColor(srgbRed: 20/255, green: 104/255, blue: 95/255, alpha: 1)
let margin: CGFloat = 50
let width = bounds.width - 2 * margin

func draw(_ text: String, _ name: String, _ size: CGFloat, at y: CGFloat, color: CGColor,
          x: CGFloat = margin, in context: CGContext = pdf, height: CGFloat = bounds.height) {
    let font = CTFontCreateWithName(name as CFString, size, nil)
    let string = NSAttributedString(string: text, attributes: [
        NSAttributedString.Key(kCTFontAttributeName as String): font,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): color,
        NSAttributedString.Key(kCTLigatureAttributeName as String): 0
    ])
    let line = CTLineCreateWithAttributedString(string)
    let rightEdge = context === pdf ? bounds.width - margin : width
    precondition(x + CTLineGetTypographicBounds(line, nil, nil, nil) <= rightEdge, "Line too long: \(text)")
    context.textPosition = CGPoint(x: x, y: height - y)
    CTLineDraw(line, context)
}

let groups: [(label: String, students: Int, score: Double)] = [
    ("4 minutes or more", 24, 8.1), ("Under 4 minutes", 24, 7.4)
]
let chartHeight: CGFloat = 160

// Embed a single image so the chart labels require OCR, unlike the table and caption.
func makeChart() -> CGImage {
    let scale: CGFloat = 4
    let chart = CGContext(data: nil, width: Int(width * scale), height: Int(chartHeight * scale),
        bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    chart.scaleBy(x: scale, y: scale)
    chart.setFillColor(gray: 1, alpha: 1)
    chart.fill(CGRect(x: 0, y: 0, width: width, height: chartHeight))
    func label(_ text: String, _ x: CGFloat, _ y: CGFloat, size: CGFloat = 13) {
        draw(text, "AvenirNext-DemiBold", size, at: y, color: ink, x: x, in: chart, height: chartHeight)
    }
    let left: CGFloat = 141
    let unit: CGFloat = 25
    label("Mean recall score", left, 22, size: 15)
    for tick in stride(from: 0, through: 10, by: 2) {
        let x = left + CGFloat(tick) * unit
        chart.setFillColor(teal.copy(alpha: tick == 0 ? 0.6 : 0.18)!)
        chart.fill(CGRect(x: x, y: 32, width: 1, height: 92))
        label(String(tick), x - (tick == 10 ? 7 : 3), 148, size: 12)
    }
    for (i, group) in groups.enumerated() {
        let y = 60 + CGFloat(i) * 44
        let barLength = CGFloat(group.score) * unit
        chart.setFillColor(i == 0 ? teal : ink)
        chart.fill(CGRect(x: left, y: chartHeight - y - 12, width: barLength, height: 24))
        label(group.label, 3, y + 4)
        label(String(group.score), left + barLength + 8, y + 4, size: 14)
    }
    return chart.makeImage()!
}

func drawResults() -> [String] {
    let tableTitle = "Table 1. Scores on the ten-question test"
    draw(tableTitle, "AvenirNext-DemiBold", 16, at: 199, color: teal)
    let rows = [["Reading time", "Students", "Mean score"]]
        + groups.map { [$0.label, String($0.students), String($0.score)] }
    let columns: [CGFloat] = [64, 258, 361]
    pdf.setFillColor(teal.copy(alpha: 0.08)!)
    pdf.fill(CGRect(x: margin, y: bounds.height - 253, width: width, height: 36))
    for (i, row) in rows.enumerated() {
        let baseline = 240 + CGFloat(i) * 36
        for (cell, x) in zip(row, columns) {
            draw(cell, i == 0 ? "AvenirNext-DemiBold" : "Georgia", 14,
                 at: baseline, color: ink, x: x)
        }
        pdf.setFillColor(teal.copy(alpha: 0.25)!)
        pdf.fill(CGRect(x: margin, y: bounds.height - baseline - 13, width: width, height: 0.75))
    }
    pdf.draw(makeChart(), in: CGRect(x: margin, y: bounds.height - 350 - chartHeight,
                                     width: width, height: chartHeight))
    let caption = "Figure 1. Mean recall score by reading time."
    let note = "Each bar represents 24 students. Scores range from 0 to 10."
    draw(caption, "AvenirNext-DemiBold", 15, at: 542, color: teal)
    draw(note, "Georgia", 13.5, at: 565, color: ink)
    return [tableTitle] + rows.map { $0.joined(separator: " ") } + [caption, note]
}

var expected = [String]()
for (i, page) in pages.enumerated() {
    pdf.beginPDFPage(nil)
    let header = String(format: "FICTIONAL SAMPLE   /   %02d OF %02d", i + 1, pages.count)
    draw(header, "AvenirNext-DemiBold", 11, at: 58, color: teal)
    draw(page.title, "Georgia", 34, at: 128, color: ink)
    pdf.setFillColor(teal)
    pdf.fill(CGRect(x: margin, y: bounds.height - 158, width: 46, height: 3))
    var lines = [header, page.title]
    if i == 2 { lines += drawResults() }
    for (index, section) in page.sections.enumerated() {
        let top = 213 + CGFloat(index) * 177
        draw(section.0, "AvenirNext-DemiBold", 18, at: top, color: teal)
        for (j, line) in section.1.components(separatedBy: "\n").enumerated() {
            draw(line, "Georgia", 16, at: top + 33 + CGFloat(j) * 25, color: ink)
        }
        lines += [section.0, section.1]
    }
    pdf.setFillColor(teal.copy(alpha: 0.3)!)
    pdf.fill(CGRect(x: margin, y: 50, width: width, height: 1))
    pdf.endPDFPage()
    expected.append(lines.joined(separator: "\n"))
}
pdf.closePDF()

// Validate the same selectable text and reading order that the app will translate.
let document = PDFDocument(url: output)!
precondition(document.pageCount == expected.count)
for (i, source) in expected.enumerated() {
    let text = document.page(at: i)!.string ?? ""
    print(text)
    let words = text.split(whereSeparator: \.isWhitespace)
    precondition(words == source.split(whereSeparator: \.isWhitespace), "Page \(i + 1) extraction mismatch")
    precondition((50...85).contains(words.count))
    print("Page \(i + 1) verified (\(words.count) words).")
}
