import XCTest

/// Drives the app against a local Aruvi. `test.sh` says where it is and who to sign in as.
@MainActor class AruviTest: XCTestCase {
    let app = XCUIApplication()
    private let settings = ProcessInfo.processInfo.environment
    var address: String { settings["ARUVI_ADDRESS"] ?? "http://localhost:4100" }

    /// Where to keep pictures, when that's what a run is for.
    var pictures: String? { settings["ARUVI_PICTURES"] }

    func shoot(_ name: String) throws {
        guard let pictures else { throw XCTSkip("Nowhere to keep the pictures") }
        Thread.sleep(forTimeInterval: 1.2)
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: pictures).appending(path: "\(name).png"))
    }

    override func setUp() async throws {
        continueAfterFailure = false
        #if !targetEnvironment(macCatalyst)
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
        type(email + "\n", in: app.textFields["email"])
        type(password + "\n", in: app.secureTextFields["password"])
        // iOS offers to keep the password, over whatever comes next.
        let notNow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Not Now"]
        if notNow.waitForExistence(timeout: 6) { notNow.tap() } else if app.buttons["Not Now"].exists { app.buttons["Not Now"].tap() }
        XCTAssertTrue(items.firstMatch.waitForExistence(timeout: 20), "The library shows after signing in")
    }

    func back() { app.navigationBars.buttons.element(boundBy: 0).tap() }

    var items: XCUIElementQuery { app.descendants(matching: .any).matching(identifier: "item") }

    func type(_ text: String, in field: XCUIElement) {
        XCTAssertTrue(field.waitForExistence(timeout: 15))
        field.tap()
        field.typeText(text)
    }

    func save(_ text: String) {
        app.buttons["Add"].firstMatch.tap()
        let field = app.descendants(matching: .any).matching(identifier: "add-text").firstMatch
        type(text, in: field)
        app.buttons["save"].tap()
        XCTAssertTrue(field.waitForNonExistence(timeout: 5))
    }

    func row(_ text: String) -> XCUIElement { items.containing(NSPredicate(format: "label CONTAINS %@", text)).firstMatch }

    /// What the server itself has, so a test can tell what was sent from what only shows here.
    func serverHas(_ text: String) async throws -> Bool {
        let origin = try XCTUnwrap(URL(string: address))
        var signIn = URLRequest(url: origin.appending(path: "api/auth/sign-in/email"))
        signIn.httpMethod = "POST"
        signIn.setValue("application/json", forHTTPHeaderField: "Content-Type")
        signIn.setValue(address, forHTTPHeaderField: "Origin")
        signIn.httpBody = try JSONEncoder().encode(["email": settings["ARUVI_EMAIL"], "password": settings["ARUVI_PASSWORD"]])
        let session = URLSession(configuration: .ephemeral)
        _ = try await session.data(for: signIn)
        let (data, _) = try await session.data(from: origin.appending(path: "api/v1/items").appending(queryItems: [URLQueryItem(name: "limit", value: "20")]))
        return String(decoding: data, as: UTF8.self).contains(text)
    }
}
