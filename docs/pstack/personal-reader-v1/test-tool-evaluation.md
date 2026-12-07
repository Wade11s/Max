# macOS test tool evaluation

## Decision

Do not adopt `@e2e-dev/desktop` for this project. Keep MyGo automation as the primary real-app verification path.

An integration prototype is not justified. The tool's official documentation excludes the content layer used by this app.

## Evidence

The requested article introduces `@e2e-dev/desktop` for native macOS apps. The article also states:

> The desktop engine is for native controls. It doesn't support browser windows, Electron apps, or web views.

Source: <https://e2e.com/blog/test-your-macos-app-with-e2e>

The desktop documentation repeats that browser windows, Electron apps, and web views are unsupported. It identifies the engine as experimental and requires Accessibility and Screen Recording permissions.

Sources:

- <https://e2e.com/docs/desktop.md>
- <https://e2e.com/docs/reference/desktop.md>
- <https://github.com/e2e-inc/e2e/tree/main/packages/desktop>

The repository and npm package use Apache-2.0. The project is maintained. These facts do not change the Webview limitation.

## Fit with this app

The app's native MyGo window hosts its main React UI in WKWebView. The test must read and drive that DOM, call the real Go behavior, and capture the result. An accessibility-only tool that excludes web views cannot perform those checks.

Using `@e2e-dev/web` against a Vite development server would not test the desktop artifact. It would omit the MyGo window, Go bindings, SQLite native module, application data directory, and desktop lifecycle.

MyGo automation already proved the required path on a real macOS window:

- `idle` waits for the app.
- `eval` drives the page and reads rendered results.
- `capture` saves window screenshots.
- The harness uses an isolated data directory and cleans up its own process.

The external tool offers useful JUnit and report artifacts. Those artifacts are secondary to driving the actual content layer. The project harness can produce equivalent evidence without adding a second test engine.

## Benchmark interpretation

The article's speed comparison uses one AppKit sign-in form on one machine. It does not measure a WKWebView, this app, or CI. It is not evidence of a benefit for this project.

## Future complement

Re-evaluate `agent-desktop` only if the app gains native file panels, native dialogs, or menu interactions that MyGo `eval` cannot drive. Use it for that native surface only. Do not add a second end-to-end framework for the Webview.

Any future adoption decision requires a real-app experiment and current documentation. This decision applies to the evaluated version and current app architecture.
