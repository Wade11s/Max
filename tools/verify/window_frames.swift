import AppKit
import CoreGraphics
import CoreMedia
import Foundation
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

final class FrameCollector: NSObject, SCStreamOutput, SCStreamDelegate {
    let cropRect: CGRect
    let startTime = Date()
    let duration: TimeInterval
    var frames: [CGImage] = []
    var finished = false
    let lock = NSLock()
    let ciContext = CIContext()

    init(cropRect: CGRect, duration: TimeInterval) {
        self.cropRect = cropRect
        self.duration = duration
    }

    func markFinished() {
        lock.lock()
        finished = true
        lock.unlock()
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        markFinished()
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen else { return }
        if Date().timeIntervalSince(startTime) >= duration {
            markFinished()
            return
        }
        guard let imageBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let ciImage = CIImage(cvImageBuffer: imageBuffer)
        let extent = ciImage.extent
        let x = max(0.0, cropRect.origin.x)
        let y = max(0.0, extent.height - cropRect.origin.y - cropRect.height)
        let ciCrop = CGRect(
            x: x,
            y: y,
            width: min(cropRect.width, extent.width - x),
            height: min(cropRect.height, extent.height - y)
        )
        guard ciCrop.width > 10, ciCrop.height > 10 else { return }
        let cropped = ciImage.cropped(to: ciCrop)
        guard let cgImage = ciContext.createCGImage(cropped, from: ciCrop) else { return }
        lock.lock()
        if !finished {
            frames.append(cgImage)
        }
        lock.unlock()
    }
}

guard CommandLine.arguments.count == 7 else {
    fputs("usage: window_frames <pid> <scale> <dialogW> <dialogH> <durationSec> <outDir>\n", stderr)
    exit(2)
}

let targetPid = pid_t(CommandLine.arguments[1]) ?? 0
let scale = max(1.0, Double(CommandLine.arguments[2]) ?? 2.0)
let dialogW = Double(CommandLine.arguments[3]) ?? 420.0
let dialogH = Double(CommandLine.arguments[4]) ?? 220.0
let duration = Double(CommandLine.arguments[5]) ?? 4.6
let outDir = URL(fileURLWithPath: CommandLine.arguments[6], isDirectory: true)

try FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
let done = DispatchSemaphore(value: 0)
var runError: Error?
var capturedCount = 0
var windowFrameDesc = ""

Task {
    do {
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false)
        guard let app = content.applications.first(where: { $0.processID == targetPid }) else {
            throw NSError(domain: "window_frames", code: 1, userInfo: [NSLocalizedDescriptionKey: "no SCApplication for pid \(targetPid)"])
        }
        let appWindows = content.windows.filter { $0.owningApplication?.processID == targetPid && $0.frame.width >= 400 && $0.frame.height >= 300 }
        guard let mainWin = appWindows.first(where: { $0.title == "Max Reader" }) ?? appWindows.first else {
            throw NSError(domain: "window_frames", code: 2, userInfo: [NSLocalizedDescriptionKey: "no SCWindow for pid \(targetPid)"])
        }
        guard let display = content.displays.first(where: { $0.frame.intersects(mainWin.frame) }) ?? content.displays.first else {
            throw NSError(domain: "window_frames", code: 3, userInfo: [NSLocalizedDescriptionKey: "no matching SCDisplay"])
        }
        let filter = SCContentFilter(display: display, including: [app], exceptingWindows: [])
        let config = SCStreamConfiguration()
        config.width = Int(Double(display.width) * scale)
        config.height = Int(Double(display.height) * scale)
        config.minimumFrameInterval = CMTime(value: 1, timescale: 60)
        config.queueDepth = 8
        config.showsCursor = false
        config.backgroundColor = CGColor.white

        let cropX = mainWin.frame.origin.x + (mainWin.frame.width - dialogW) / 2.0
        let cropY = mainWin.frame.origin.y + (mainWin.frame.height - dialogH) / 2.0
        let relX = (cropX - display.frame.origin.x) * scale
        let relY = (cropY - display.frame.origin.y) * scale
        let cropRect = CGRect(x: relX, y: relY, width: dialogW * scale, height: dialogH * scale)
        windowFrameDesc = "\(Int(mainWin.frame.origin.x)),\(Int(mainWin.frame.origin.y)),\(Int(mainWin.frame.width)),\(Int(mainWin.frame.height))"

        let collector = FrameCollector(cropRect: cropRect, duration: duration)
        let stream = SCStream(filter: filter, configuration: config, delegate: collector)
        let queue = DispatchQueue(label: "max.motion.frames", qos: .userInteractive)
        try stream.addStreamOutput(collector, type: .screen, sampleHandlerQueue: queue)
        try await stream.startCapture()
        try? await Task.sleep(nanoseconds: UInt64(duration * 1_000_000_000))
        collector.markFinished()
        try? await stream.stopCapture()

        let frames = collector.frames
        capturedCount = frames.count
        for (i, cgImage) in frames.enumerated() {
            let url = outDir.appendingPathComponent(String(format: "%04d.png", i + 1))
            if let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) {
                CGImageDestinationAddImage(dest, cgImage, nil)
                CGImageDestinationFinalize(dest)
            }
        }
    } catch {
        runError = error
    }
    done.signal()
}

done.wait()
if let error = runError {
    fputs("error: \(error.localizedDescription)\n", stderr)
    exit(1)
}
print("{\"frames\": \(capturedCount), \"windowFrame\": \"\(windowFrameDesc)\"}")
