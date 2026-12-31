import XCTest

/// Pictures of signing in, to look at. `test.sh signin` runs it.
@MainActor final class SignInTourTests: AruviTest {
    func testSignIn() throws {
        try XCTSkipIf(pictures == nil, "Only for looking at")
        launch(fresh: true)
        let address = app.textFields["address"]
        // The largest text puts it further down.
        if !address.waitForExistence(timeout: 10) { app.swipeUp() }
        XCTAssertTrue(address.waitForExistence(timeout: patience))
        XCTAssertFalse(app.keyboards.firstMatch.exists, "The keyboard waits to be asked for")
        try shoot("1-first")
        address.tap()
        try shoot("2-keyboard")
        address.typeText("localhost:1\n")
        XCTAssertTrue(app.descendants(matching: .any)["problem"].firstMatch.waitForExistence(timeout: patience))
        try shoot("3-wrong-address")
        // At its end, to delete what's there.
        address.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
        address.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20) + self.address + "\n")
        XCTAssertTrue(app.textFields["email"].waitForExistence(timeout: patience))
        try shoot("4-password")
        let forgot = app.buttons["forgot"].firstMatch
        if !forgot.exists || !forgot.isHittable { app.swipeUp() }
        forgot.tap()
        try shoot("5-forgot")
        back()
        let create = app.buttons["create"].firstMatch
        if create.waitForExistence(timeout: 2) {
            create.tap()
            try shoot("6-create")
            back()
        }
        back()
        XCTAssertTrue(address.waitForExistence(timeout: patience))
    }
}
