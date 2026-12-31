package com.praveenjuge.aruvi.kit

import org.junit.Assert.assertEquals
import org.junit.Test

/** By itself, since what it looks at depends on what Java loads first. */
class PlaceTests {
    @Test fun theListsOfPlacesAreWholeWhicheverIsReadFirst() {
        val first = Class.forName("com.praveenjuge.aruvi.kit.Place\$Fixed").enumConstants.size
        assertEquals(9, first)
        assertEquals(listOf(Place.Fixed.Untagged, Place.Fixed.Unfiled, Place.Fixed.Broken), Place.loose)
        assertEquals(listOf(Place.Fixed.Everything, Place.Fixed.Later, Place.Fixed.Pinned, Place.Fixed.Archive), Place.main)
    }
}
