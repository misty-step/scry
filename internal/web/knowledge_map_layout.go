package web

import (
	"fmt"
	"sort"
)

type mapBox struct{ X, Y, W, H int }

func (b mapBox) String() string { return fmt.Sprintf("%d %d %d %d", b.X, b.Y, b.W, b.H) }

type mapLayout struct{ World, Home mapBox }

type mapComponent struct {
	nodes        []int64
	edges        []int // indexes into the view's edges
	dependencies int
}

func (v *knowledgeMap) layout() {
	adjacent := make(map[int64][]int)
	for i, edge := range v.Edges {
		adjacent[edge.A] = append(adjacent[edge.A], i)
		adjacent[edge.B] = append(adjacent[edge.B], i)
	}

	visited := map[int64]bool{}
	components := []mapComponent{}
	for _, node := range v.Nodes {
		if visited[node.ID] {
			continue
		}
		c := mapComponent{nodes: []int64{node.ID}}
		visited[node.ID] = true
		seenEdge := map[int]bool{}
		for i := 0; i < len(c.nodes); i++ {
			id := c.nodes[i]
			for _, index := range adjacent[id] {
				edge := v.Edges[index]
				if !seenEdge[index] {
					seenEdge[index] = true
					c.edges = append(c.edges, index)
					if edge.Dependency() {
						c.dependencies++
					}
				}
				next := edge.B
				if next == id {
					next = edge.A
				}
				if !visited[next] {
					visited[next] = true
					c.nodes = append(c.nodes, next)
				}
			}
		}
		components = append(components, c)
	}
	sort.SliceStable(components, func(i, j int) bool {
		a, b := components[i], components[j]
		if a.dependencies != b.dependencies {
			return a.dependencies > b.dependencies
		}
		return len(a.nodes) > len(b.nodes)
	})

	desktop, phone := map[int64]mapBox{}, map[int64]mapBox{}
	v.Desktop = v.place(components, desktop, false)
	v.Phone = v.place(components, phone, true)
	for i := range v.Nodes {
		n := &v.Nodes[i]
		n.Desktop, n.Phone = desktop[n.ID], phone[n.ID]
	}
	v.Graph = append([]mapNode(nil), v.Nodes...)
	home := v.Desktop.Home
	sort.SliceStable(v.Graph, func(i, j int) bool {
		a, b := v.Graph[i].Desktop, v.Graph[j].Desktop
		aHome, bHome := a.X < home.W && a.Y < home.H, b.X < home.W && b.Y < home.H
		if aHome != bHome {
			return aHome
		}
		if aHome && a.X != b.X {
			return a.X < b.X
		}
		return a.Y < b.Y
	})
}

// ranks condenses cycles before layering. A cyclic group shares a rank,
// so links keep their actual direction even when they cannot all go forward.
func (v knowledgeMap) ranks(c mapComponent) [][]int64 {
	next := map[int64][]int64{}
	directional := false
	for _, i := range c.edges {
		e := v.Edges[i]
		if e.Directional() {
			next[e.A] = append(next[e.A], e.B)
			directional = true
		}
	}
	rank := map[int64]int{}
	if !directional {
		// Related-only components get visual layers by distance from the
		// first concept. Their edges retain the neutral line treatment.
		neighbors := map[int64][]int64{}
		for _, i := range c.edges {
			e := v.Edges[i]
			neighbors[e.A] = append(neighbors[e.A], e.B)
			neighbors[e.B] = append(neighbors[e.B], e.A)
		}
		rank[c.nodes[0]] = 0
		for _, id := range c.nodes { // already in breadth-first order
			for _, b := range neighbors[id] {
				if _, seen := rank[b]; !seen {
					rank[b] = rank[id] + 1
				}
			}
		}
	} else {
		// Tarjan emits strongly connected groups in reverse topological order.
		order, low, onStack := map[int64]int{}, map[int64]int{}, map[int64]bool{}
		stack, groups := []int64{}, [][]int64{}
		groupOf := map[int64]int{}
		var visit func(int64)
		visit = func(id int64) {
			order[id] = len(order) + 1
			low[id] = order[id]
			stack = append(stack, id)
			onStack[id] = true
			for _, b := range next[id] {
				if order[b] == 0 {
					visit(b)
					low[id] = min(low[id], low[b])
				} else if onStack[b] {
					low[id] = min(low[id], order[b])
				}
			}
			if low[id] != order[id] {
				return
			}
			group := []int64{}
			for {
				b := stack[len(stack)-1]
				stack = stack[:len(stack)-1]
				onStack[b] = false
				groupOf[b] = len(groups)
				group = append(group, b)
				if b == id {
					break
				}
			}
			groups = append(groups, group)
		}
		for _, id := range c.nodes {
			if order[id] == 0 {
				visit(id)
			}
		}
		gr := make([]int, len(groups))
		for g := len(groups) - 1; g >= 0; g-- {
			for _, id := range groups[g] {
				rank[id] = gr[g]
				for _, b := range next[id] {
					if target := groupOf[b]; target != g {
						gr[target] = max(gr[target], gr[g]+1)
					}
				}
			}
		}
	}

	layers := [][]int64{}
	for _, id := range c.nodes {
		r := rank[id]
		for len(layers) <= r {
			layers = append(layers, nil)
		}
		layers[r] = append(layers[r], id)
	}
	parents := map[int64][]int64{}
	for _, i := range c.edges {
		e := v.Edges[i]
		if e.Dependency() && rank[e.A] < rank[e.B] {
			parents[e.B] = append(parents[e.B], e.A)
		}
	}
	// Match sibling order to the previous layers' prerequisite positions.
	// This keeps parallel learning routes from needlessly crossing.
	bands := map[int64]float64{}
	for _, layer := range layers {
		scores := map[int64]float64{}
		for i, id := range layer {
			score := float64(i) / float64(len(layer))
			if refs := parents[id]; len(refs) > 0 {
				score = 0
				for _, parent := range refs {
					score += bands[parent] / float64(len(refs))
				}
			}
			scores[id] = score
		}
		sort.SliceStable(layer, func(i, j int) bool { return scores[layer[i]] < scores[layer[j]] })
		for i, id := range layer {
			bands[id] = float64(i) / float64(len(layer))
		}
	}
	return layers
}

// Coordinates use a primary axis along dependency depth and a secondary
// axis across each layer. Phones swap the axes for a top-to-bottom graph.
func (v *knowledgeMap) place(components []mapComponent, boxes map[int64]mapBox, phone bool) mapLayout {
	major, minor, gap, rowGap := 178, 86, 65, 27
	if phone {
		major, minor, gap, rowGap = 86, 148, 42, 18
	}
	const margin, columnGap, rowGapBetweenComponents = 30, 28, 68
	layout := mapLayout{}
	rowWidth := 1024
	if phone {
		rowWidth = 790
	}
	x, y, rowHeight := 0, 0, 0
	for _, c := range components {
		layers := v.ranks(c)
		widest := 1
		for _, layer := range layers {
			widest = max(widest, len(layer))
		}
		breadth := widest*minor + (widest-1)*rowGap
		length := len(layers)*major + (len(layers)-1)*gap
		w, h := length+2*margin, breadth+2*margin
		if phone {
			w, h = h, w
		}
		if x > 0 && x+w > rowWidth {
			x, y, rowHeight = 0, y+rowHeight+rowGapBetweenComponents, 0
		}
		size := mapBox{x, y, w, h}
		if layout.Home.W == 0 {
			layout.Home = size
		}
		layout.World.W = max(layout.World.W, x+w)
		layout.World.H = max(layout.World.H, y+h)
		rowHeight = max(rowHeight, h)
		positions := make(map[int64]mapBox, len(c.nodes))
		for rank, layer := range layers {
			center := (breadth - len(layer)*minor - (len(layer)-1)*rowGap) / 2
			for slot, id := range layer {
				pos := mapBox{margin + rank*(major+gap), margin + center + slot*(minor+rowGap), major, minor}
				positions[id] = pos
				if phone {
					boxes[id] = mapBox{pos.Y + x, pos.X + y, pos.H, pos.W}
				} else {
					boxes[id] = mapBox{pos.X + x, pos.Y + y, pos.W, pos.H}
				}
			}
		}
		parallel := map[[2]int64]int{}
		rail := 9
		for _, i := range c.edges {
			e := &v.Edges[i]
			pair := [2]int64{min(e.A, e.B), max(e.A, e.B)}
			// Center the first edge, then alternate additional paths on
			// either side so typed connections can share a pair of nodes.
			n := parallel[pair]
			parallel[pair]++
			port := (n + 1) / 2 * 11
			if n%2 == 0 {
				port = -port
			}
			a, b := positions[e.A], positions[e.B]
			path := mapRoute(a, b, gap, port, rail, size, phone)
			if max(a.X, b.X)-min(a.X, b.X) > major+gap {
				rail += 5
				if rail > margin-10 {
					rail = 9
				}
			}
			if phone {
				e.Mobile = path
			} else {
				e.Path = path
			}
		}
		x += w + columnGap
	}
	return layout
}

func mapRoute(a, b mapBox, gap, port, rail int, layout mapBox, phone bool) string {
	point := func(x, y int) string {
		if phone {
			return fmt.Sprintf("%d,%d", y+layout.X, x+layout.Y)
		}
		return fmt.Sprintf("%d,%d", x+layout.X, y+layout.Y)
	}
	y1, y2 := a.Y+a.H/2+port, b.Y+b.H/2+port
	if a.X == b.X {
		x := a.X + a.W
		bend := x + min(gap/2, 20) + port/3
		return fmt.Sprintf("M%s C%s %s %s", point(x, y1), point(bend, y1), point(bend, y2), point(x+2, y2))
	}
	x1, x2 := a.X+a.W, b.X-2
	if a.X > b.X {
		x1, x2 = a.X, b.X+b.W+2
	}
	if distance := max(a.X, b.X) - min(a.X, b.X); distance == a.W+gap {
		mid := (x1 + x2) / 2
		return fmt.Sprintf("M%s C%s %s %s", point(x1, y1), point(mid, y1), point(mid, y2), point(x2, y2))
	}
	// A skip-layer edge travels outside the component, with bends safely
	// inside the gaps on either side of the intermediate ranks.
	h1, h2 := x1+gap/2, x2-gap/2
	if x1 > x2 {
		h1, h2 = x1-gap/2, x2+gap/2
	}
	return fmt.Sprintf("M%s C%s %s %s C%s %s %s C%s %s %s",
		point(x1, y1), point(h1, y1), point(h1, rail), point(h1, rail),
		point(h1, rail), point(h2, rail), point(h2, rail),
		point(h2, rail), point(h2, y2), point(x2, y2))
}
