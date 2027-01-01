// Vision OCR helper for Nankai timetable PDF pages.
// usage: ocr_vision <image> [langs]   ->  "minX midY w h<TAB>text<TAB>c@x,y,w,h ..."
import Foundation
import Vision
import AppKit

let args = CommandLine.arguments
guard args.count > 1 else { print("usage: ocr_vision <image> [langs]"); exit(1) }
let path = args[1]
let langs = (args.count > 2 ? args[2] : "ja-JP,en-US").split(separator: ",").map(String.init)
guard let image = NSImage(contentsOfFile: path) else { print("image load failed"); exit(1) }
var rect = CGRect(origin: .zero, size: image.size)
guard let cg = image.cgImage(forProposedRect: &rect, context: nil, hints: nil) else { print("cg failed"); exit(1) }
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = langs
request.usesLanguageCorrection = false
request.minimumTextHeight = 0.005
let handler = VNImageRequestHandler(cgImage: cg, options: [:])
try handler.perform([request])
let obs = request.results ?? []
var items = obs.compactMap { o -> (CGRect, String, [String], [CGRect])? in
  guard let c = o.topCandidates(1).first else { return nil }
  let s = c.string
  var boxes = [CGRect]()
  var idx = s.startIndex
  while idx < s.endIndex {
    let next = s.index(after: idx)
    if let bo = try? c.boundingBox(for: idx..<next) { boxes.append(bo.boundingBox) } else { boxes.append(CGRect.null) }
    idx = next
  }
  return (o.boundingBox, s, s.map(String.init), boxes)
}
items.sort { a, b in
  if abs(a.0.midY - b.0.midY) > 0.01 { return a.0.midY > b.0.midY }
  return a.0.minX < b.0.minX
}
var lines = [String]()
for (box, text, chars, boxes) in items {
  var parts = [String]()
  for (i, ch) in chars.enumerated() {
    let b = boxes[i]
    if b.isNull { parts.append("\(ch)@null") }
    else { parts.append(String(format: "%@@%.4f,%.4f,%.4f,%.4f", ch, b.minX, b.minY, b.width, b.height)) }
  }
  lines.append(String(format: "%.4f %.4f %.4f %.4f\t%@\t%@", box.minX, box.midY, box.width, box.height, text, parts.joined(separator: " ")))
}
print(lines.joined(separator: "\n"))
