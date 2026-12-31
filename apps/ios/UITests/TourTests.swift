import XCTest

/// Opens every main screen and keeps a picture of each, to look at. `test.sh tour` runs it.
@MainActor final class TourTests: AruviTest {
    func testTour() throws {
        try XCTSkipIf(pictures == nil, "Only for looking at")
        launch(fresh: true)
        _ = app.textFields["address"].waitForExistence(timeout: patience)
        try shoot("01-address")
        try signIn()
        Thread.sleep(forTimeInterval: 2)
        try shoot("02-everything")
        if UIDevice.current.userInterfaceIdiom == .pad { try wide() } else { try phone() }
    }

    private func phone() throws {
        app.searchFields.firstMatch.tap()
        try shoot("03-suggestions")
        app.searchFields.firstMatch.typeText("design")
        Thread.sleep(forTimeInterval: 1)
        try shoot("04-results")
        app.terminate()
        launch()
        _ = items.firstMatch.waitForExistence(timeout: patience)
        app.buttons["pill-link"].tap()
        try shoot("05-pill")
        items.firstMatch.press(forDuration: 1.2)
        try shoot("06-menu")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        app.buttons["view"].tap()
        try shoot("07-view")
        app.buttons["List"].firstMatch.tap()
        Thread.sleep(forTimeInterval: 1)
        try shoot("08-list")
        items.firstMatch.swipeLeft(velocity: .slow)
        try shoot("09-swipe")
        app.buttons["view"].tap()
        if !app.buttons["Grid"].firstMatch.waitForExistence(timeout: 1) { app.buttons["view"].tap() }
        app.buttons["Grid"].firstMatch.tap()
        app.buttons["pill-all"].tap()

        open("Explore")
        try shoot("10-explore")
        app.swipeUp()
        try shoot("11-explore-end")
        app.swipeDown()
        try page("Read later", "12-read-later") {
            guard items.firstMatch.waitForExistence(timeout: patience) else { return }
            items.firstMatch.tap()
            Thread.sleep(forTimeInterval: 2)
            try shoot("13-reader")
            app.buttons["details"].tap()
            try shoot("14-details")
            app.buttons["done"].tap()
            back()
        }
        try page("Highlights", "15-highlights")
        try page("Shuffle", "16-shuffle")
        try page("all-folders", "17-folders")
        try page("all-tags", "18-tags")
        try page("Activity", "23-activity")
        open("Add")
        try shoot("19-add")
        open("Settings")
        try shoot("20-settings")
        try page("Devices", "21-devices")
        try page("Storage", "22-storage")
    }

    private func page(_ name: String, _ picture: String, then: () throws -> Void = {}) throws {
        // At the largest text a row also says how many.
        let row = app.buttons.matching(NSPredicate(format: "identifier == %@ OR label == %@ OR label BEGINSWITH %@", name, name, "\(name),")).firstMatch
        for _ in 0..<10 where !row.exists || !row.isHittable { app.swipeUp(velocity: .slow) }
        row.tap()
        try shoot(picture)
        try then()
        back()
    }

    private func wide() throws {
        row("Colors to try").tap()
        Thread.sleep(forTimeInterval: 2)
        try shoot("03-reader")
        XCUIDevice.shared.orientation = .portrait
        try shoot("04-reader-upright")
        XCUIDevice.shared.orientation = .landscapeLeft
        app.buttons["details"].tap()
        try shoot("05-details")
        app.buttons["done"].tap()
        app.buttons["view"].tap()
        app.buttons["List"].firstMatch.tap()
        try shoot("06-list")
        app.buttons["view"].tap()
        app.buttons["Grid"].firstMatch.tap()
        app.buttons["add"].firstMatch.tap()
        try shoot("07-add")
        app.buttons["Cancel"].firstMatch.tap()
        for (index, page) in ["Highlights", "Reminders", "Shuffle", "Trips"].enumerated() {
            app.staticTexts[page].firstMatch.tap()
            try shoot("\(String(format: "%02d", index + 8))-\(page.lowercased())")
        }
        app.collectionViews["sidebar"].firstMatch.swipeUp()
        app.staticTexts["Settings"].firstMatch.tap()
        try shoot("12-settings")
        app.staticTexts["Storage"].firstMatch.tap()
        try shoot("13-storage")
    }

    /// Puts the widget on the home screen, the way a person does.
    func testWidget() throws {
        try signIn()
        XCUIDevice.shared.press(.home)
        let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        home.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72)).press(forDuration: 2)
        home.buttons["Edit"].firstMatch.tap()
        home.buttons["Add Widget"].firstMatch.tap()
        let search = home.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: patience), home.debugDescription)
        search.tap()
        search.typeText("Aruvi")
        let found = home.collectionViews.cells.containing(NSPredicate(format: "label CONTAINS 'Aruvi'")).firstMatch
        (found.waitForExistence(timeout: patience) ? found : home.staticTexts["Aruvi"].firstMatch).tap()
        Thread.sleep(forTimeInterval: 3)
        try shoot("24-widget-gallery")
        home.swipeLeft()
        Thread.sleep(forTimeInterval: 1)
        let add = home.buttons.matching(NSPredicate(format: "label CONTAINS 'Add Widget'")).firstMatch
        XCTAssertTrue(add.waitForExistence(timeout: patience), home.debugDescription)
        add.tap()
        Thread.sleep(forTimeInterval: 2)
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 4)
        try shoot("25-widget")
    }
}
