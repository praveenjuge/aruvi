import Network
import XCTest

@MainActor final class FlowTests: AruviTest {
    override func tearDownWithError() throws { try tidy("by \(Self.run)") }

    func testSearchKeepsThePagesGrey() throws {
        launch(fresh: true)
        try signIn()
        XCTAssertTrue(items.firstMatch.waitForExistence(timeout: patience))
        let page = try edge()
        app.searchFields.firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Folders"].waitForExistence(timeout: patience))
        XCTAssertEqual(try edge(), page, "What search opens has the same background as the page")
    }

    /// The colour beside what's on the page, once nothing moves.
    private func edge() throws -> [UInt8] {
        Thread.sleep(forTimeInterval: 1)
        let picture = try XCTUnwrap(app.screenshot().image.cgImage)
        var colour = [UInt8](repeating: 0, count: 4)
        let one = try XCTUnwrap(CGContext(data: &colour, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        let spot = try XCTUnwrap(picture.cropping(to: CGRect(x: picture.width / 100, y: picture.height * 2 / 5, width: 1, height: 1)))
        one.draw(spot, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        return colour
    }

    func testSignInRefusesAWrongAddressAndPassword() throws {
        launch(fresh: true)
        XCTAssertTrue(app.descendants(matching: .any)["privacy"].firstMatch.waitForExistence(timeout: patience), "Apple and Google both want the privacy policy in the app")
        type("localhost:1\n", in: app.textFields["address"])
        XCTAssertTrue(app.descendants(matching: .any)["problem"].firstMatch.waitForExistence(timeout: patience))
        let field = app.textFields["address"]
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20))
        type(address + "\n", in: field)
        type("someone@example.com\n", in: app.textFields["email"])
        type("not the password\n", in: app.secureTextFields["password"])
        XCTAssertTrue(app.descendants(matching: .any)["problem"].firstMatch.waitForExistence(timeout: patience))
    }

    func testTheKeyboardLeavesTheAddressInSight() throws {
        launch(fresh: true)
        let field = app.textFields["address"], next = app.buttons["continue"]
        XCTAssertTrue(field.waitForExistence(timeout: patience))
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: patience))
        Thread.sleep(forTimeInterval: 1)
        // The white around the words is taller than they are.
        XCTAssertLessThanOrEqual(field.frame.midY + 26, next.frame.minY - 6, "Nothing covers its lower edge")
    }

    func testSaveAndUndo() throws {
        try signIn()
        let note = "Saved by \(Self.run) \(UUID().uuidString.prefix(8))"
        save(note, andStay: true)
        app.buttons["undo"].tap()
        open("Everything")
        XCTAssertTrue(row(note).waitForNonExistence(timeout: patience), "Undo takes it back")
        XCTAssertFalse(try serverHas(note), "On the server too")
    }

    func testSaveOfflineThenReconnect() throws {
        try signIn()
        launch(offline: true)
        XCTAssertTrue(items.firstMatch.waitForExistence(timeout: patience), "What was here before still is")
        XCTAssertTrue(app.descendants(matching: .any)["status"].firstMatch.waitForExistence(timeout: patience), "It says it's offline")
        let note = "Written offline by \(Self.run) \(UUID().uuidString.prefix(8))"
        save(note)
        XCTAssertTrue(row(note).waitForExistence(timeout: patience))
        let early = try serverHas(note)
        XCTAssertFalse(early, "Nothing was sent yet")

        // Closed and opened again with a connection.
        launch()
        XCTAssertTrue(row(note).waitForExistence(timeout: patience))
        var sent = false
        for _ in 0..<20 where !sent {
            sent = try serverHas(note)
            if !sent { Thread.sleep(forTimeInterval: 0.5) }
        }
        XCTAssertTrue(sent, "It was sent once there was a connection")
        XCTAssertEqual(items.containing(NSPredicate(format: "label CONTAINS %@", note)).count, 1, "And it's there once")
    }

    func testSignOutLeavesNothing() throws {
        try signIn()
        openSettings()
        app.buttons["sign-out"].tap()
        app.buttons.matching(NSPredicate(format: "label ==[c] 'Sign out' AND identifier != 'sign-out'")).firstMatch.tap()
        XCTAssertTrue(app.textFields["address"].waitForExistence(timeout: patience))
        launch(offline: true)
        XCTAssertTrue(app.textFields["address"].waitForExistence(timeout: patience), "Still signed out after opening it again")
        XCTAssertEqual(items.count, 0)
    }

    func testSearchIsThereAndFinds() throws {
        try signIn()
        let field = app.searchFields.firstMatch
        func assertShown(_ when: String) {
            XCTAssertTrue(field.waitForExistence(timeout: patience) && field.isHittable, "The search field shows without scrolling, \(when)")
            XCTAssertFalse(app.keyboards.firstMatch.exists, "And waits to be tapped")
        }
        assertShown("after signing in")
        launch()
        assertShown("as soon as it opens")
        row("Colors to try").tap()
        XCTAssertTrue(app.buttons["details"].waitForExistence(timeout: patience))
        back()
        assertShown("back from an item")
        open("Explore")
        open("Everything")
        assertShown("back from another tab")
        field.tap()
        field.typeText("Kyoto")
        XCTAssertTrue(row("Kyoto plan").waitForExistence(timeout: patience))
        XCTAssertTrue(row("Weeknight dal").waitForNonExistence(timeout: patience), "Only what matches")
        app.buttons["pill-pdf"].tap()
        XCTAssertTrue(row("Kyoto plan").waitForNonExistence(timeout: patience), "A note isn't a PDF")
        app.buttons["pill-note"].tap()
        XCTAssertTrue(row("Kyoto plan").waitForExistence(timeout: patience))
        XCTAssertTrue(app.buttons["pill-note"].isSelected)
    }

    func testPillsLookTheSameInAGridAndAList() throws {
        try signIn()
        let pill = app.buttons["pill-note"]
        func width(in layout: String) -> CGFloat {
            app.buttons["view"].tap()
            app.buttons[layout].firstMatch.tap()
            _ = pill.waitForExistence(timeout: patience)
            Thread.sleep(forTimeInterval: 1)
            return pill.frame.width
        }
        XCTAssertEqual(width(in: "List"), width(in: "Grid"), accuracy: 0.5)
    }

    func testToastsGoAway() throws {
        let texts = (1...2).map { _ in "A toast by \(Self.run) \(UUID().uuidString.prefix(6))" }
        try signIn()
        let undo = app.buttons["undo"]
        func assertGoes(_ when: String) { XCTAssertTrue(undo.waitForNonExistence(timeout: patience), "It goes by itself, \(when)") }
        save(texts[0])
        save(texts[1])
        assertGoes("when one follows another")
        func pin() {
            row("Colors to try").press(forDuration: 1)
            app.buttons.matching(NSPredicate(format: "label IN {'Pin', 'Unpin'}")).firstMatch.tap()
            XCTAssertTrue(undo.waitForExistence(timeout: patience))
        }
        pin()
        open("Explore")
        open("Everything")
        assertGoes("after switching tabs")
        pin()
        row("Kyoto plan").tap()
        back()
        assertGoes("after opening an item")
    }

    func testLanguageChangesTheWords() throws {
        try signIn()
        openSettings()
        app.buttons["language"].tap()
        app.buttons["Deutsch"].firstMatch.tap()
        launch()
        XCTAssertTrue(app.buttons["Alles"].waitForExistence(timeout: patience), "Everything, in German")
        open("Einstellungen")
        app.buttons["language"].tap()
        app.buttons["Wie das Gerät"].firstMatch.tap()
        launch()
        XCTAssertTrue(app.buttons["Everything"].waitForExistence(timeout: patience))
    }

    func testShareFromSafari() throws {
        try signIn()
        try share(says: "Saved", picture: "share-sheet")
    }

    func testShareSheetSpeaksTheLanguagePickedInTheApp() throws {
        try signIn()
        app.launchEnvironment = [:]
        app.launchArguments = ["-AppleLanguages", "(ta)"]
        app.launch()
        XCTAssertTrue(items.firstMatch.waitForExistence(timeout: patience))
        try share(says: "சேமிக்கப்பட்டது", picture: "share-sheet-tamil")
        app.launchArguments = []
        app.launch()
    }

    /// Safari shares one that isn't there yet as a blank page, without its address.
    func testSaysWhenAPageIsStillLoading() throws {
        try signIn()
        let silent = try NWListener(using: .tcp)
        silent.newConnectionHandler = { $0.start(queue: .global()) }
        let isUp = expectation(description: "It listens")
        silent.stateUpdateHandler = { if case .ready = $0 { isUp.fulfill() } }
        silent.start(queue: .global())
        defer { silent.cancel() }
        wait(for: [isUp], timeout: patience)
        let safari = try openShareSheet(try XCTUnwrap(URL(string: "http://localhost:\(silent.port!.rawValue)/by-a-flow-test")))
        XCTAssertTrue(safari.staticTexts["Still loading"].waitForExistence(timeout: patience))
        safari.buttons["done"].tap()
    }

    /// A page Aruvi makes without scripts: its app can take a slow machine over a minute to start in Safari.
    private var lightPage: (url: URL, words: String) { (URL(string: "\(address)/s/by-a-flow-test")!, "This link doesn't work anymore") }

    private func share(says saved: String, picture: String) throws {
        let safari = try openShareSheet(lightPage.url, shows: lightPage.words)
        XCTAssertTrue(safari.staticTexts[saved].waitForExistence(timeout: patience), "It's saved without pressing anything")
        try? shoot(picture)
        safari.buttons["undo"].tap()
        XCTAssertTrue(safari.buttons["undo"].waitForNonExistence(timeout: patience))
    }

    /// Opens a page in Safari and shares it with Aruvi. Without words, it's one that never answers.
    private func openShareSheet(_ url: URL, shows words: String? = nil) throws -> XCUIApplication {
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        safari.launch()
        // Safari's own start page is there first, and stays until a page answers. It can't be shared.
        XCUIDevice.shared.system.open(words == nil ? lightPage.url : url)
        let page = safari.webViews.staticTexts[words ?? lightPage.words].firstMatch
        XCTAssertTrue(page.waitForExistence(timeout: patience))
        if words == nil {
            XCUIDevice.shared.system.open(url)
            XCTAssertTrue(page.waitForNonExistence(timeout: patience))
        }
        XCTAssertTrue(safari.webViews.firstMatch.waitForExistence(timeout: patience))
        let share = safari.buttons["ShareButton"]
        if !share.waitForExistence(timeout: 5) {
            safari.buttons["MoreMenuButton"].tap()
            XCTAssertTrue(share.waitForExistence(timeout: patience))
        }
        share.tap()
        let aruvi = safari.descendants(matching: .any).matching(NSPredicate(format: "label == 'Aruvi' AND elementType IN %@", [XCUIElement.ElementType.cell.rawValue, XCUIElement.ElementType.button.rawValue])).firstMatch
        XCTAssertTrue(aruvi.waitForExistence(timeout: patience), safari.debugDescription)
        aruvi.tap()
        return safari
    }

    func testLinksOpenTheRightPlace() throws {
        try signIn()
        // Each of these opens the app again, and a fresh one would be signed out.
        app.launchEnvironment = [:]
        app.open(try XCTUnwrap(URL(string: "aruvi://later")))
        XCTAssertTrue(app.navigationBars["Read later"].waitForExistence(timeout: patience))
        app.open(try XCTUnwrap(URL(string: "aruvi://search?q=dal")))
        XCTAssertTrue(app.searchFields.firstMatch.waitForExistence(timeout: patience))
        XCTAssertEqual(app.searchFields.firstMatch.value as? String, "dal")
        app.open(try XCTUnwrap(URL(string: "aruvi://add")))
        XCTAssertTrue(app.navigationBars["Add"].waitForExistence(timeout: patience))
    }

    func testEveryPageStartsRightUnderItsTitle() throws {
        try signIn()
        var gaps: [String: CGFloat] = [:]
        for page in ["Explore", "Add", "Settings"] {
            open(page)
            let title = app.navigationBars[page].staticTexts[page].firstMatch
            XCTAssertTrue(title.waitForExistence(timeout: patience))
            // The first text on the page is in its first box, unless it's a heading.
            let box = app.collectionViews.firstMatch.cells.firstMatch
            XCTAssertTrue(box.waitForExistence(timeout: patience))
            Thread.sleep(forTimeInterval: 1)
            gaps[page] = (box.frame.minY - title.frame.maxY).rounded()
        }
        XCTAssertLessThanOrEqual(gaps.values.max()!, 20, "\(gaps)")
        XCTAssertLessThanOrEqual(gaps.values.max()! - gaps.values.min()!, 1, "\(gaps)")
    }

    func testThemeStaysAfterOpeningAgain() throws {
        try signIn()
        XCTAssertGreaterThan(brightness(), 0.5, "Light to begin with")
        openSettings()
        app.buttons["theme"].tap()
        app.buttons["Dark"].firstMatch.tap()
        Thread.sleep(forTimeInterval: 1)
        XCTAssertLessThan(brightness(), 0.5, "It changes at once")
        launch()
        XCTAssertTrue(items.firstMatch.waitForExistence(timeout: patience))
        XCTAssertLessThan(brightness(), 0.5, "And stays")
    }

    func testUndoFromActivity() throws {
        let text = "Trashed by \(Self.run) \(UUID().uuidString.prefix(6))"
        try signIn()
        save(text)
        row(text).press(forDuration: 1)
        app.buttons["Move to trash"].tap()
        XCTAssertTrue(row(text).waitForNonExistence(timeout: patience))
        open("Explore")
        app.swipeUp()
        for _ in 0..<8 where !app.buttons["Activity"].firstMatch.exists { app.swipeUp() }
        app.buttons["Activity"].firstMatch.tap()
        let undo = app.buttons.matching(identifier: "undo-change").firstMatch
        XCTAssertTrue(undo.waitForExistence(timeout: patience))
        XCTAssertTrue(undo.label.contains("trash"), "The newest change comes first: \(undo.label)")
        undo.tap()
        XCTAssertTrue(app.buttons.matching(identifier: "redo-change").firstMatch.waitForExistence(timeout: patience))
        open("Everything")
        XCTAssertTrue(row(text).waitForExistence(timeout: patience), "It's back in the list")
        let isBack = try serverHas(text)
        XCTAssertTrue(isBack)
    }

    /// How light the page is, from 0 to 1, in the margin beside the list.
    private func brightness() -> CGFloat {
        let image = XCUIScreen.main.screenshot().image.cgImage!
        var pixel = [UInt8](repeating: 0, count: 4)
        let context = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(image, in: CGRect(x: -4, y: -CGFloat(image.height) / 2, width: CGFloat(image.width), height: CGFloat(image.height)))
        return (CGFloat(pixel[0]) + CGFloat(pixel[1]) + CGFloat(pixel[2])) / 765
    }

    func testWhatIsTypedStays() throws {
        try signIn()
        open("Add")
        let field = app.descendants(matching: .any).matching(identifier: "add-text").firstMatch
        type("Half a thought", in: field)
        // Typing here counts as a hardware keyboard, so the one on screen leaves for a second and comes back.
        Thread.sleep(forTimeInterval: 2)
        // It covers the tabs, and goes down with a finger.
        if app.keyboards.firstMatch.exists { app.swipeDown() }
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: patience))
        open("Explore")
        open("Add")
        XCTAssertEqual(field.value as? String, "Half a thought")
    }

    private func openSettings() {
        open("Settings")
        XCTAssertTrue(app.buttons["sign-out"].waitForExistence(timeout: patience))
    }
}
