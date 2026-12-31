import XCTest

@MainActor final class FlowTests: AruviTest {
    override func tearDown() async throws { try await tidy("by a flow test") }

    func testSignInRefusesAWrongAddressAndPassword() throws {
        launch(fresh: true)
        type("localhost:1\n", in: app.textFields["address"])
        XCTAssertTrue(app.descendants(matching: .any)["problem"].firstMatch.waitForExistence(timeout: 15))
        let field = app.textFields["address"]
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20))
        type(address + "\n", in: field)
        type("someone@example.com\n", in: app.textFields["email"])
        type("not the password\n", in: app.secureTextFields["password"])
        XCTAssertTrue(app.descendants(matching: .any)["problem"].firstMatch.waitForExistence(timeout: 15))
    }

    func testSaveAndUndo() async throws {
        try signIn()
        let note = "Saved by a flow test \(UUID().uuidString.prefix(8))"
        save(note)
        XCTAssertTrue(row(note).waitForExistence(timeout: 5), "It shows at once")
        let undo = app.buttons["undo"]
        XCTAssertTrue(undo.waitForExistence(timeout: 5))
        undo.tap()
        XCTAssertTrue(row(note).waitForNonExistence(timeout: 10), "Undo takes it back")
    }

    func testSaveOfflineThenReconnect() async throws {
        try signIn()
        launch(offline: true)
        XCTAssertTrue(items.firstMatch.waitForExistence(timeout: 10), "What was here before still is")
        XCTAssertTrue(app.descendants(matching: .any)["status"].firstMatch.waitForExistence(timeout: 10), "It says it's offline")
        let note = "Written offline by a flow test \(UUID().uuidString.prefix(8))"
        save(note)
        XCTAssertTrue(row(note).waitForExistence(timeout: 5))
        let early = try await serverHas(note)
        XCTAssertFalse(early, "Nothing was sent yet")

        // Closed and opened again with a connection.
        launch()
        XCTAssertTrue(row(note).waitForExistence(timeout: 10))
        var sent = false
        for _ in 0..<20 where !sent {
            sent = try await serverHas(note)
            if !sent { try await Task.sleep(for: .milliseconds(500)) }
        }
        XCTAssertTrue(sent, "It was sent once there was a connection")
        XCTAssertEqual(items.containing(NSPredicate(format: "label CONTAINS %@", note)).count, 1, "And it's there once")
    }

    func testSignOutLeavesNothing() throws {
        try signIn()
        openSettings()
        app.buttons["sign-out"].tap()
        app.buttons.matching(NSPredicate(format: "label ==[c] 'Sign out' AND identifier != 'sign-out'")).firstMatch.tap()
        XCTAssertTrue(app.textFields["address"].waitForExistence(timeout: 10))
        launch(offline: true)
        XCTAssertTrue(app.textFields["address"].waitForExistence(timeout: 10), "Still signed out after opening it again")
        XCTAssertEqual(items.count, 0)
    }

    func testSearchIsThereAndFinds() throws {
        try signIn()
        let field = app.searchFields.firstMatch
        func assertShown(_ when: String) {
            XCTAssertTrue(field.waitForExistence(timeout: 5) && field.isHittable, "The search field shows without scrolling, \(when)")
            XCTAssertFalse(app.keyboards.firstMatch.exists, "And waits to be tapped")
        }
        assertShown("after signing in")
        launch()
        assertShown("as soon as it opens")
        row("Colors to try").tap()
        XCTAssertTrue(app.buttons["details"].waitForExistence(timeout: 5))
        back()
        assertShown("back from an item")
        app.buttons["Explore"].firstMatch.tap()
        app.buttons["Everything"].firstMatch.tap()
        assertShown("back from another tab")
        field.tap()
        field.typeText("Kyoto")
        XCTAssertTrue(row("Kyoto plan").waitForExistence(timeout: 10))
        XCTAssertTrue(row("Weeknight dal").waitForNonExistence(timeout: 10), "Only what matches")
        app.buttons["pill-pdf"].tap()
        XCTAssertTrue(row("Kyoto plan").waitForNonExistence(timeout: 10), "A note isn't a PDF")
        app.buttons["pill-note"].tap()
        XCTAssertTrue(row("Kyoto plan").waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["pill-note"].isSelected)
    }

    func testPillsLookTheSameInAGridAndAList() throws {
        try signIn()
        let pill = app.buttons["pill-note"]
        func width(in layout: String) -> CGFloat {
            app.buttons["view"].tap()
            app.buttons[layout].firstMatch.tap()
            _ = pill.waitForExistence(timeout: 5)
            Thread.sleep(forTimeInterval: 1)
            return pill.frame.width
        }
        XCTAssertEqual(width(in: "List"), width(in: "Grid"), accuracy: 0.5)
    }

    func testWhatIsTypedStays() throws {
        try signIn()
        app.buttons["Add"].firstMatch.tap()
        let field = app.descendants(matching: .any).matching(identifier: "add-text").firstMatch
        type("Half a thought", in: field)
        app.buttons["Explore"].firstMatch.tap()
        app.buttons["Add"].firstMatch.tap()
        XCTAssertEqual(field.value as? String, "Half a thought")
    }

    private func openSettings() {
        app.buttons["Settings"].firstMatch.tap()
        XCTAssertTrue(app.buttons["sign-out"].waitForExistence(timeout: 5))
    }
}
