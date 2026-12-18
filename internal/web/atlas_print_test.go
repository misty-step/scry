package web

import (
	"bytes"
	"crypto/sha256"
	"image/png"
	"testing"

	"scry/internal/atlas"
)

func TestStory_ATLAS3_SubjectPrints(t *testing.T) {
	// Exercise every slot, including subjects formed from recurring titles.
	var topics []atlas.Topic
	add := func(name string) {
		id := int64(len(topics) + 1)
		topics = append(topics, atlas.Topic{ID: id, Name: name, Concepts: []atlas.Concept{{ID: id, Stage: 1}}})
	}
	for _, name := range []string{"memory", "moon", "biology", "poetry", "history", "math", "rust", "bread", "miscellany"} {
		add(name)
	}
	for ch := 'a'; ch <= 'o'; ch++ {
		add("subject" + string(ch) + " 1")
		add("subject" + string(ch) + " 2")
	}
	grid, _ := atlas.Index(topics, atlas.Query{}, 0, 0)
	seen := map[[32]byte]string{}
	for _, g := range grid.Groups {
		data, err := staticFS.ReadFile("static/atlas/prints/" + g.Plate + ".png")
		if err != nil {
			t.Fatal(err)
		}
		key := sha256.Sum256(data)
		if prev := seen[key]; prev != "" {
			t.Errorf("%s repeats the print for %s", g.Name, prev)
		}
		seen[key] = g.Name
		img, err := png.Decode(bytes.NewReader(data))
		if err != nil {
			t.Fatalf("%s: %v", g.Name, err)
		}
		box := img.Bounds()
		if box.Dx() < 256 || box.Dy() < 256 {
			t.Errorf("%s lacks a high-resolution print: %v", g.Name, box)
		}
		ink := 0
		for y := range box.Dy() {
			for x := range box.Dx() {
				_, _, _, a := img.At(x, y).RGBA()
				if a != 0 {
					ink++
					if x == 0 || y == 0 || x == box.Dx()-1 || y == box.Dy()-1 {
						t.Fatalf("%s touches the cut edge", g.Name)
					}
				}
			}
		}
		if ink < box.Dx()*box.Dy()/20 {
			t.Errorf("%s is nearly empty", g.Name)
		}
	}
	if len(seen) != 24 {
		t.Errorf("got %d distinct prints in a full grid", len(seen))
	}
}
