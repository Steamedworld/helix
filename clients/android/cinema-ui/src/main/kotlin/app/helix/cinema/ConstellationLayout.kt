package app.helix.cinema

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.sin

/** A node placed on the map. [x] and [y] are pixels from the top-left of a square of side `side`. */
data class Placed(val node: ConstNode, val x: Float, val y: Float, val ring: Int, val edge: ConstEdge?)

/**
 * Bounded, deterministic radial layout for Media Constellations. Pure Kotlin so it can be tested without a device.
 *
 * The Home has already chosen and bounded the graph (40 nodes, 60 edges). This only decides where the already-chosen
 * nodes go: the focus sits in the centre, the strongest connections on the inner ring, weaker ones outward, and
 * connections of the same kind stay together. Rings hold only as many nodes as fit at [gap] apart, so nodes never
 * overlap and never leave the square. It never drops, adds, reorders by its own idea of importance, or invents a node.
 */
object ConstellationLayout {
    const val MAX_NODES = 40
    private val RING = floatArrayOf(.36f, .66f, .96f)

    fun place(focus: ConstNode, nodes: List<ConstNode>, edges: List<ConstEdge>, side: Float, gap: Float): List<Placed> {
        val c = side / 2f
        val reach = c - gap / 2f
        val byNode = HashMap<String, ConstEdge>()
        for (e in edges) {
            val other = if (e.from == focus.id) e.to else if (e.to == focus.id) e.from else null
            if (other != null) { val cur = byNode[other]; if (cur == null || e.strength > cur.strength) byNode[other] = e }
        }
        // Strongest first (stable: the Home's order breaks ties); only nodes connected to the focus are placed.
        val ranked = nodes.filter { it.id != focus.id && byNode.containsKey(it.id) }.take(MAX_NODES)
            .withIndex().sortedWith(compareByDescending<IndexedValue<ConstNode>> { byNode[it.value.id]!!.strength }.thenBy { it.index }).map { it.value }
        val out = ArrayList<Placed>(ranked.size + 1)
        out += Placed(focus, c, c, -1, null)
        // Group by nominal ring capacity first, then spread the rings that are actually used across the available radius,
        // so a small constellation is not a tiny cluster. Spreading only ever increases a ring's radius, so capacity holds.
        val groups = ArrayList<List<ConstNode>>()
        var i = 0
        for (f in RING) {
            if (i >= ranked.size) break
            val cap = maxOf(1, floor(2.0 * PI * reach * f / gap).toInt())
            groups += ranked.subList(i, minOf(ranked.size, i + cap)); i += groups.last().size
        }
        val k = groups.size
        groups.forEachIndexed { ri, grp ->
            val f = if (k == 1) .7f else .5f + .46f * ri / (k - 1)
            val r = reach * maxOf(f, RING[ri])
            val take = grp.sortedWith(compareBy({ byNode[it.id]!!.relation }, { -byNode[it.id]!!.strength }))
            val offset = ri * 0.35 // rotate each ring so neighbours on different rings are not collinear with the focus
            take.forEachIndexed { n, node ->
                val a = -PI / 2 + offset + 2.0 * PI * n / take.size
                out += Placed(node, (c + r * cos(a)).toFloat(), (c + r * sin(a)).toFloat(), ri, byNode[node.id])
            }
        }
        return out
    }

    /** Nodes the Home sent that the map had no room for; the list view always shows every one. */
    fun omitted(nodes: List<ConstNode>, focus: ConstNode, placed: List<Placed>): Int = nodes.count { it.id != focus.id } - (placed.size - 1)
}
