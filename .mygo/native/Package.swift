// swift-tools-version: 6.0
// Written by mygo: the app's native modules as one package, for Xcode and
// SourceKit-LSP. Edit the modules' own Package.swift instead.
import PackageDescription

let package = Package(
    name: "NativeModules",
    platforms: [.macOS("10.15")],
    products: [
        .library(name: "Sqlitecore", type: .dynamic, targets: ["Sqlitecore"]),
    ],
    dependencies: [
    ],
    targets: [
        .target(name: "Sqlitecore", dependencies: ["CSQLite"], path: "Sources/Sqlitecore"),
    ],
    swiftLanguageModes: [.v5]
)
