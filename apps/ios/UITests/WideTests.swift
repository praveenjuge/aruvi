import XCTest

/// What an iPad has and an iPhone doesn't: the sidebar, and an item beside the list.
@MainActor final class WideTests: AruviTest {
    override func setUp() async throws {
        try await super.setUp()
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Only on an iPad")
    }

    func testEachColumnHasItsOwnBar() throws {
        try signIn()
        XCTAssertFalse(app.buttons["close-item"].exists, "Nothing is open at first")
        row("Colors to try").tap()
        let close = app.buttons["close-item"]
        for side in [UIDeviceOrientation.landscapeLeft, .portrait] {
            XCUIDevice.shared.orientation = side
            XCTAssertTrue(close.waitForExistence(timeout: patience), "It stays open")
            Thread.sleep(forTimeInterval: 1.5)
            let edge = close.frame.minX
            for own in [app.searchFields.firstMatch, app.buttons["add"], app.buttons["view"]] { XCTAssertLessThanOrEqual(own.frame.maxX, edge, "\(own) stays over the list") }
            for own in ["details", "actions"] { XCTAssertGreaterThan(app.buttons[own].frame.minX, edge, "\(own) is with the item") }
        }
        close.tap()
        XCTAssertTrue(close.waitForNonExistence(timeout: patience))
    }

    func testAFolderInAFolderOpensFromTheSidebar() throws {
        try signIn()
        app.staticTexts["Trips"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Trips"].waitForExistence(timeout: patience), "One with folders inside opens too")
        let inside = app.staticTexts["Japan"].firstMatch
        if !inside.exists { app.buttons["Trips"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.89, dy: 0.5)).tap() }
        XCTAssertTrue(inside.waitForExistence(timeout: patience))
        inside.tap()
        XCTAssertTrue(app.navigationBars["Japan"].waitForExistence(timeout: patience))
    }

    /// ⌘, needs a row of the sidebar to have the focus. Until then iPadOS opens its own Settings app, whatever the menu says.
    func testShortcutsWork() throws {
        try signIn()
        launch()
        XCTAssertTrue(items.firstMatch.waitForExistence(timeout: patience))
        app.typeKey("2", modifierFlags: .command)
        XCTAssertTrue(app.navigationBars["Read later"].waitForExistence(timeout: patience), "Before anything has the focus")
        app.staticTexts["Pinned"].firstMatch.tap()
        app.typeKey(",", modifierFlags: .command)
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: patience))
    }
}
