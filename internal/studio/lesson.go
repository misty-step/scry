// Package studio contains the teaching content rendered in a Concept Learning Studio.
package studio

import "strings"

type Lesson struct {
	Intuition string    `json:"intuition"`
	Why       string    `json:"why"`
	Example   string    `json:"example"`
	Steps     [3]string `json:"steps"`
}

type Figure struct {
	Asset, Alt, Caption string
	Width, Height       int
}

// Curated lessons have a reviewed explanation, a worked example and optional local art.
func Curated(title string) (Lesson, *Figure) {
	switch strings.ToLower(strings.TrimSpace(title)) {
	case "elaborative interrogation":
		return Lesson{
				Intuition: "When you learn a fact, ask yourself why it is true. Answer in your own words by connecting the fact to something you already understand.",
				Why:       "Explaining the cause ties the new fact to knowledge you can already retrieve. A specific, accurate connection gives you another way to recall the fact later.",
				Example:   "A metal spoon feels colder than a wooden one in the same room. Why? Metal carries heat away from your hand faster. What you feel is the rate of heat loss, even when both spoons have the same temperature.",
				Steps:     [3]string{"Read the fact", "Ask why", "Make the link"},
			}, &Figure{"studio-spoons.svg", "Heat leaves a hand faster through a metal spoon than through a wooden spoon at the same room temperature.",
				"Both spoons start at room temperature. The metal spoon draws heat from your hand faster.", 640, 200}
	case "opportunity cost", "scarcity and opportunity cost":
		return Lesson{
			Intuition: "The cost of a choice includes the value of the best alternative you give up by making it.",
			Why:       "Time, money and attention are limited. Comparing a choice with its best available alternative shows the trade-off, even when the choice is free.",
			Example:   "You go to a free concert instead of working a shift that would pay $80. If the shift was your best alternative, the concert's opportunity cost is the $80 you would have earned.",
			Steps:     [3]string{"Make a choice", "Find the alternative", "Value what you give up"},
		}, nil
	}
	return Lesson{}, nil
}
