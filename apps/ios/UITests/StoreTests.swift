import XCTest

/// Takes the App Store's pictures of the sample library. `store/pictures.sh` runs it.
@MainActor final class StoreTests: AruviTest {
    func testPictures() throws {
        try XCTSkipIf(pictures == nil, "Only for the store")
        app.launchArguments = ["-theme", "light"]
        try signIn()
        Thread.sleep(forTimeInterval: 5)
        try shoot("1-everything")
        if UIDevice.current.userInterfaceIdiom == .pad { try wide() } else { try phone() }
        app.terminate()
        app.launchArguments = ["-theme", "dark"]
        launch()
        XCTAssertTrue(items.firstMatch.waitForExistence(timeout: patience))
        if UIDevice.current.userInterfaceIdiom == .pad { row("Yosemite").tap() }
        Thread.sleep(forTimeInterval: 3)
        try shoot("6-dark")
    }

    private func find(_ words: String) {
        app.searchFields.firstMatch.tap()
        app.searchFields.firstMatch.typeText("\(words)\n")
        Thread.sleep(forTimeInterval: 6)
    }

    private func phone() throws {
        find("yosemite")
        row("Yosemite").tap()
        Thread.sleep(forTimeInterval: 4)
        try shoot("2-reader")
        back()
        app.terminate()
        launch()
        find("japan")
        try shoot("3-search")
        app.terminate()
        launch()
        open("Explore")
        try shoot("4-explore")
        open("Add")
        app.descendants(matching: .any).matching(identifier: "add-text").firstMatch.tap()
        app.typeText("https://en.wikipedia.org/wiki/Stepwell")
        try shoot("5-add")
    }

    private func wide() throws {
        row("Yosemite").tap()
        Thread.sleep(forTimeInterval: 4)
        try shoot("2-reader")
        app.staticTexts["Highlights"].firstMatch.tap()
        Thread.sleep(forTimeInterval: 1)
        try shoot("3-highlights")
        app.staticTexts["Art"].firstMatch.tap()
        Thread.sleep(forTimeInterval: 2)
        try shoot("4-folder")
        app.buttons["add"].firstMatch.tap()
        type("https://en.wikipedia.org/wiki/Stepwell", in: app.descendants(matching: .any).matching(identifier: "add-text").firstMatch)
        try shoot("5-add")
    }
}
