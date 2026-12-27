// Package navigation finds paths over the known blocks and walks them.
package navigation

import (
	"container/heap"

	"github.com/frogcreative/project-aether/internal/world"
)

// Grid is the block knowledge the path finder needs.
type Grid interface{ Class(world.Pos) world.Class }

const maxDrop = 3

func open(g Grid, p world.Pos) bool {
	c := g.Class(p)
	return c == world.Passable || c == world.Liquid
}

// Standable reports whether a player can be with their feet in p.
func Standable(g Grid, p world.Pos) bool {
	if !open(g, p) || !open(g, p.Add(0, 1, 0)) {
		return false
	}
	return g.Class(p.Add(0, -1, 0)) == world.Solid || g.Class(p) == world.Liquid
}

func neighbours(g Grid, p world.Pos, out []world.Pos) []world.Pos {
	for _, d := range [4][2]int{{1, 0}, {-1, 0}, {0, 1}, {0, -1}} {
		n := p.Add(d[0], 0, d[1])
		switch {
		case Standable(g, n):
			out = append(out, n)
		case open(g, p.Add(0, 2, 0)) && Standable(g, n.Add(0, 1, 0)):
			out = append(out, n.Add(0, 1, 0))
		case open(g, n) && open(g, n.Add(0, 1, 0)):
			for drop := 1; drop <= maxDrop; drop++ {
				m := n.Add(0, -drop, 0)
				if Standable(g, m) {
					out = append(out, m)
					break
				}
				if !open(g, m) {
					break
				}
			}
		}
	}
	return out
}

type item struct {
	p    world.Pos
	cost float64
	rank float64
}

type queue []item

func (q queue) Len() int           { return len(q) }
func (q queue) Less(i, j int) bool { return q[i].rank < q[j].rank }
func (q queue) Swap(i, j int)      { q[i], q[j] = q[j], q[i] }
func (q *queue) Push(x any)        { *q = append(*q, x.(item)) }
func (q *queue) Pop() any {
	old := *q
	it := old[len(old)-1]
	*q = old[:len(old)-1]
	return it
}

// Find runs A*. When the goal is not reached it returns the path to the node with
// the lowest heuristic, so long journeys can proceed in stages.
func Find(g Grid, start world.Pos, goal func(world.Pos) bool, h func(world.Pos) float64, maxNodes int) ([]world.Pos, bool) {
	cost := map[world.Pos]float64{start: 0}
	from := map[world.Pos]world.Pos{}
	q := &queue{{p: start, rank: h(start)}}
	best, bestH := start, h(start)
	var buf []world.Pos
	build := func(end world.Pos) []world.Pos {
		var path []world.Pos
		for p := end; p != start; p = from[p] {
			path = append(path, p)
		}
		for i, j := 0, len(path)-1; i < j; i, j = i+1, j-1 {
			path[i], path[j] = path[j], path[i]
		}
		return path
	}
	for n := 0; q.Len() > 0 && n < maxNodes; n++ {
		cur := heap.Pop(q).(item)
		if cur.cost > cost[cur.p] {
			continue
		}
		if goal(cur.p) {
			return build(cur.p), true
		}
		if v := h(cur.p); v < bestH {
			best, bestH = cur.p, v
		}
		buf = neighbours(g, cur.p, buf[:0])
		for _, next := range buf {
			step := 1.0
			if g.Class(next) == world.Liquid {
				step = 4
			}
			if next.Y != cur.p.Y {
				step += 0.5
			}
			c := cur.cost + step
			if old, ok := cost[next]; ok && old <= c {
				continue
			}
			cost[next], from[next] = c, cur.p
			heap.Push(q, item{next, c, c + h(next)})
		}
	}
	return build(best), false
}
