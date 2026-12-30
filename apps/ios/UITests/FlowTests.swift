import XCTest

@MainActor final class FlowTests: AruviTest {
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
        let note = "Saved by a test \(UUID().uuidString.prefix(8))"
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
        let note = "Written offline \(UUID().uuidString.prefix(8))"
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

    private func openSettings() {
        if app.buttons["places"].exists { app.buttons["places"].tap() }
        app.buttons["Settings"].firstMatch.tap()
        XCTAssertTrue(app.buttons["sign-out"].waitForExistence(timeout: 5))
    }
}
