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
        var i = 0
        for ((ri, f) in RING.withIndex()) {
            if (i >= ranked.size) break
            val r = reach * f
            val cap = maxOf(1, floor(2.0 * PI * r / gap).toInt())
            val take = ranked.subList(i, minOf(ranked.size, i + cap)).sortedWith(compareBy({ byNode[it.id]!!.relation }, { -byNode[it.id]!!.strength }))
            i += take.size
            val offset = ri * 0.35 // rotate each ring so neighbours on different rings are not collinear with the focus
            take.forEachIndexed { k, n ->
                val a = -PI / 2 + offset + 2.0 * PI * k / take.size
                out += Placed(n, (c + r * cos(a)).toFloat(), (c + r * sin(a)).toFloat(), ri, byNode[n.id])
            }
        }
        return out
    }

    /** Nodes the Home sent that the map had no room for; the list view always shows every one. */
    fun omitted(nodes: List<ConstNode>, focus: ConstNode, placed: List<Placed>): Int = nodes.count { it.id != focus.id } - (placed.size - 1)
}
