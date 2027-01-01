import XCTest

/// Drives the app against a local Aruvi. `test.sh` says where it is and who to sign in as.
@MainActor class AruviTest: XCTestCase {
    let app = XCUIApplication()
    private let settings = ProcessInfo.processInfo.environment
    var address: String { settings["ARUVI_ADDRESS"] ?? "http://localhost:4100" }

    /// As long as a slow machine may need: GitHub's stand still for over a minute. Only a test that fails takes it all.
    let patience: TimeInterval = 180

    /// Where to keep pictures, when that's what a run is for.
    var pictures: String? { settings["ARUVI_PICTURES"] }

    func shoot(_ name: String) throws {
        guard let pictures else { throw XCTSkip("Nowhere to keep the pictures") }
        Thread.sleep(forTimeInterval: 1.2)
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: pictures).appending(path: "\(name).png"))
    }

    override func setUp() async throws {
        continueAfterFailure = false
        #if os(iOS)
        XCUIDevice.shared.orientation = UIDevice.current.userInterfaceIdiom == .pad ? .landscapeLeft : .portrait
        #endif
    }

    /// Opens the app, as new or as it was left, with a connection or without.
    func launch(fresh: Bool = false, offline: Bool = false) {
        app.launchEnvironment = [:]
        if fresh { app.launchEnvironment["ARUVI_RESET"] = "1" }
        if offline { app.launchEnvironment["ARUVI_OFFLINE"] = "1" }
        if let size = settings["ARUVI_TEXT"] { app.launchArguments = ["-UIPreferredContentSizeCategoryName", size] }
        if let language = settings["ARUVI_LANGUAGE"] { app.launchArguments += ["-AppleLanguages", "(\(language))"] }
        app.launch()
    }

    func signIn() throws {
        launch(fresh: true)
        let email = try XCTUnwrap(settings["ARUVI_EMAIL"], "Run these with test.sh"), password = try XCTUnwrap(settings["ARUVI_PASSWORD"])
        type(address + "\n", in: app.textFields["address"])
        let problem = app.descendants(matching: .any)["problem"].firstMatch
        // On GitHub the server can stand still for longer than the app waits for it.
        for _ in 0..<3 where !app.textFields["email"].waitForExistence(timeout: patience) && problem.exists { app.buttons["continue"].tap() }
        type(email + "\n", in: app.textFields["email"])
        type(password + "\n", in: app.secureTextFields["password"])
        // iOS offers to keep the password, over whatever comes next. It can be late, so the library isn't the end of it.
        let offers = [app, XCUIApplication(bundleIdentifier: "com.apple.springboard")].map { $0.buttons["Not Now"].firstMatch }
        var end = Date.now + patience, isIn = false, wasOffered = false, tries = 0
        while Date.now < end {
            if let offer = offers.first(where: \.exists) {
                // One that's still sliding in isn't pressed.
                offer.tap()
                wasOffered = true
            } else if wasOffered {
                break
            } else if !isIn, items.firstMatch.exists {
                (isIn, end) = (true, .now + 20)
            } else if !isIn, problem.exists {
                // Several simulators share the server's limit on signing in.
                Thread.sleep(forTimeInterval: 15)
                type(password + "\n", in: app.secureTextFields["password"])
                Thread.sleep(forTimeInterval: 2)
                tries += 1
                if tries < 5 { end = .now + patience }
            }
            Thread.sleep(forTimeInterval: 0.5)
        }
        XCTAssertTrue(items.firstMatch.waitForExistence(timeout: patience), "The library shows after signing in")
    }

    func back() { app.navigationBars.buttons.element(boundBy: 0).tap() }

    var items: XCUIElementQuery { app.descendants(matching: .any).matching(identifier: "item") }

    func type(_ text: String, in field: XCUIElement) {
        XCTAssertTrue(field.waitForExistence(timeout: patience))
        let hasFocus = NSPredicate(format: "hasKeyboardFocus == true")
        tap(field) { hasFocus.evaluate(with: field) || field.descendants(matching: .any).matching(hasFocus).firstMatch.exists }
        field.typeText(text)
    }

    /// Taps until it has worked. A machine that stood still for a moment loses the tap.
    func tap(_ element: XCUIElement, until hasWorked: () -> Bool) {
        // Counted, not timed: one tap can outlast any time there is.
        for _ in 0..<10 {
            element.tap()
            for _ in 0..<10 {
                if hasWorked() { return }
                Thread.sleep(forTimeInterval: 0.5)
            }
        }
        XCTFail("Tapping \(element) does nothing")
    }

    /// Goes to a tab, which has to grow back first when it shrank while scrolling.
    func open(_ tab: String) {
        let button = app.buttons[tab].firstMatch
        if !button.exists { app.tabBars.buttons.firstMatch.tap() }
        XCTAssertTrue(button.waitForExistence(timeout: patience))
        // An iPad has no tabs, and its Add opens a sheet, which doesn't select the button.
        if app.tabBars.buttons[tab].exists { tap(button) { button.isSelected } } else { button.tap() }
    }

    func save(_ text: String, andStay stays: Bool = false) {
        open("Add")
        let field = app.descendants(matching: .any).matching(identifier: "add-text").firstMatch
        type(text, in: field)
        app.buttons["save"].tap()
        XCTAssertTrue(app.buttons["undo"].waitForExistence(timeout: patience), "It says it was saved")
        if !stays { open("Everything") }
    }

    func row(_ text: String) -> XCUIElement { items.containing(NSPredicate(format: "label CONTAINS %@", text)).firstMatch }

    /// What the server itself has, so a test can tell what was sent from what only shows here.
    func serverHas(_ text: String) throws -> Bool { try serverItems().contains { $0.note?.contains(text) == true } }

    /// In everything these tests save. Several simulators can share a library, and each tidies up only its own.
    static let run = "a flow test on \(UUID().uuidString.prefix(4))"

    /// Puts what a test saved in the trash, so the next one starts from the same library.
    func tidy(_ text: String) throws {
        let ids = try serverItems().filter { $0.note?.contains(text) == true }.map(\.id)
        if !ids.isEmpty { _ = try ask("api/v1/items/trash", ["ids": ids]) }
    }

    private struct Items: Decodable {
        struct Item: Decodable { var id: String; var note: String? }
        var items: [Item]
    }
    private func serverItems() throws -> [Items.Item] {
        // Once for each test: the server slows down who signs in again and again.
        for _ in 0..<15 where !Self.hasSession {
            let answer = try ask("api/auth/sign-in/email", ["email": settings["ARUVI_EMAIL"], "password": settings["ARUVI_PASSWORD"]])
            Self.hasSession = String(decoding: answer, as: UTF8.self).contains("\"user\"")
            if !Self.hasSession { Thread.sleep(forTimeInterval: 5) }
        }
        XCTAssertTrue(Self.hasSession, "The test signs in to the server")
        return try JSONDecoder().decode(Items.self, from: try ask("api/v1/items", Never?.none)).items
    }
    // One for all the tests: the server lets someone sign in ten times a minute.
    private static var hasSession = false
    private static let server = URLSession(configuration: .ephemeral)
    /// Waits for the answer. In an async test, a failure would hang until the time is up.
    private func ask(_ path: String, _ body: (some Encodable)?) throws -> Data {
        var request = URLRequest(url: try XCTUnwrap(URL(string: address)).appending(path: path))
        if let body {
            request.httpMethod = "POST"
            request.httpBody = try JSONEncoder().encode(body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue(address, forHTTPHeaderField: "Origin")
        }
        let answered = expectation(description: "The server answers")
        nonisolated(unsafe) var answer: Data?
        Self.server.dataTask(with: request) { data, _, _ in
            answer = data
            answered.fulfill()
        }.resume()
        wait(for: [answered], timeout: patience)
        return try XCTUnwrap(answer, "The server didn't answer")
    }
}
