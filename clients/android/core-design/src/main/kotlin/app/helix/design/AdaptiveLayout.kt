package app.helix.design

enum class WidthClass { Compact, Medium, Expanded }
enum class NavStyle { BottomBar, Rail }

/** Layout decisions derived only from window width, so they are identical on phone, tablet, foldable and split-screen. */
data class LayoutSpec(val width: WidthClass, val nav: NavStyle, val masterDetail: Boolean, val gridMinDp: Int, val contentMaxDp: Int?, val detailPaneDp: Int?)

object AdaptiveLayout {
    const val MEDIUM_MIN_DP = 600
    const val EXPANDED_MIN_DP = 840

    fun widthClass(widthDp: Int) = when { widthDp >= EXPANDED_MIN_DP -> WidthClass.Expanded; widthDp >= MEDIUM_MIN_DP -> WidthClass.Medium; else -> WidthClass.Compact }

    fun spec(widthDp: Int): LayoutSpec = when (widthClass(widthDp)) {
        WidthClass.Compact -> LayoutSpec(WidthClass.Compact, NavStyle.BottomBar, false, 116, null, null)
        WidthClass.Medium -> LayoutSpec(WidthClass.Medium, NavStyle.Rail, false, 140, 960, null)
        WidthClass.Expanded -> LayoutSpec(WidthClass.Expanded, NavStyle.Rail, true, 140, null, 420)
    }
}
