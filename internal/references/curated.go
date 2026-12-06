package references

import "strings"

// Curated supplies editorial references without calling a discovery provider.
func Curated(title string) []Reference {
	switch strings.ToLower(strings.TrimSpace(title)) {
	case "montessori & waldorf":
		return []Reference{
			{"Montessori Environments", "https://montessori-ami.org/about-montessori/montessori-environments", "Association Montessori Internationale", "How the prepared environment changes with the child’s stage of development."},
			{"Waldorf Education", "https://www.waldorfeducation.org/", "Association of Waldorf Schools of North America", "An overview of the approach, with guides for early childhood and later grades."},
			{"Montessori Education: A Review of the Evidence Base", "https://www.nature.com/articles/s41539-017-0012-7", "npj Science of Learning", "Chloë Marshall reviews Montessori classroom practices and the available outcome research."},
		}
	case "rex fundamentals":
		return []Reference{
			{"Building Effective Agents", "https://www.anthropic.com/research/building-effective-agents", "Anthropic", "Compare task routing, orchestrator–worker patterns and independent evaluation."},
			{"Effective Harnesses for Long-Running Agents", "https://www.anthropic.com/research/effective-harnesses-for-long-running-agents", "Anthropic", "Examples of recording progress so later work can resume from a clear handoff."},
			{"Making Retries Safe with Idempotent APIs", "https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/", "Amazon Builders’ Library", "Why a repeated request needs a stable identity and a repeatable result."},
		}
	case "nicene creed":
		return []Reference{
			{"Nicene Creed", "https://www.oca.org/orthodoxy/the-orthodox-faith/doctrine-scripture/the-symbol-of-faith/nicene-creed", "Orthodox Church in America", "An English text of the Creed in Eastern Orthodox use."},
			{"The Second Ecumenical Council", "https://www.oca.org/orthodoxy/the-orthodox-faith/church-history/fourth-century/the-second-ecumenical-council", "Orthodox Church in America", "Historical context for Constantinople and the Creed’s articles on the Spirit."},
			{"Consubstantial with the Father", "https://www.usccb.org/prayer-and-worship/the-mass/order-of-mass/liturgy-of-the-word/consubstantial-with-the-father", "US Conference of Catholic Bishops", "A close look at the wording that the Son shares the Father’s divine substance."},
		}
	case "cognitive & memory science":
		return []Reference{
			{"Test-Enhanced Learning", "https://anishaessingh-8.github.io/letr-lab/psy771/readings/RoedigerKarpicke2006_testenhanced.pdf", "Psychological Science", "Roediger and Karpicke compare rereading with recall practice on immediate and delayed tests."},
			{"Distributed Practice in Verbal Recall Tasks", "https://wixtedlab.ucsd.edu/publications/wixted/Cepeda_et_al_%282006%29.pdf", "Psychological Bulletin", "Cepeda and colleagues review how spacing and retention intervals affect recall."},
			{"Research on Learning and Forgetting", "https://bjorklab.psych.ucla.edu/research/", "UCLA Bjork Learning and Forgetting Lab", "A research overview covering retrieval, interleaving and spacing."},
		}
	case "vygotsky & scaffolding":
		return []Reference{
			{"Interaction Between Learning and Development", "https://home.fau.edu/musgrove/web/vygotsky1978.pdf#page=26", "Mind in Society · Florida Atlantic University", "Vygotsky’s account of the zone of proximal development."},
			{"The Role of Tutoring in Problem Solving", "https://pauldowling.me/rtf/2021.1/readings/Wood%2C%20Bruner%20%26%20Ross.pdf", "Journal of Child Psychology and Psychiatry", "Wood, Bruner and Ross describe how tutors help learners complete a challenging task."},
			{"Scaffolding in Teacher–Student Interaction", "https://link.springer.com/article/10.1007/s10648-010-9127-6", "Educational Psychology Review", "A review of responsive help, fading and transfer of responsibility."},
		}
	case "learning science":
		return []Reference{
			{"Strengthening the Student Toolbox", "https://www.aft.org/sites/default/files/media/2014/dunlosky.pdf", "American Educator", "Dunlosky compares techniques including elaborative interrogation, retrieval and spacing."},
			{"Making Things Hard on Yourself, but in a Good Way", "https://bjorklab.psych.ucla.edu/wp-content/uploads/sites/13/2016/11/Making-Things-Hard-on-Yourself-but-in-a-Good-Way-20111.pdf", "UCLA Bjork Learning and Forgetting Lab", "Elizabeth and Robert Bjork explain which practice difficulties improve later performance."},
			{"Prequestioning and Pretesting Effects", "https://link.springer.com/article/10.1007/s10648-023-09814-5", "Educational Psychology Review", "Pan and Carpenter review what happens when learners attempt questions before instruction."},
		}
	case "ozymandias":
		return []Reference{
			{"Ozymandias by Percy Bysshe Shelley", "https://poets.org/poem/ozymandias", "Academy of American Poets", "Read the sonnet in full."},
			{"Passions Read: Ozymandias", "https://ora.ox.ac.uk/objects/uuid%3A7182465c-8600-4c4d-b2cc-0be703d1eefa", "Oxford University Research Archive", "A close reading of the ruler, the sculptor and the poem’s layered account of the statue."},
			{"Statue of Ramesses II, the Younger Memnon", "https://artsandculture.google.com/asset/statue-of-ramesses-ii-the-younger-memnon/lQG69yeO93YAQA", "British Museum · Google Arts & Culture", "An Egyptian monument associated with the poem’s historical backdrop."},
		}
	case "systems & agent engineering (2026-11-28)":
		return []Reference{
			{"Monitoring Distributed Systems", "https://sre.google/sre-book/monitoring-distributed-systems/", "Google Site Reliability Engineering", "How to monitor latency, traffic, errors and saturation."},
			{"Handling Overload", "https://sre.google/sre-book/handling-overload/", "Google Site Reliability Engineering", "Patterns for preserving useful service under high demand."},
			{"The Bitter Lesson", "https://www.cs.utexas.edu/~eunsol/courses/data/bitter_lesson.pdf", "Rich Sutton · UT Austin", "Sutton argues for general methods that can make use of increases in computation."},
		}
	case "agent & harness engineering":
		return []Reference{
			{"Effective Harnesses for Long-Running Agents", "https://www.anthropic.com/research/effective-harnesses-for-long-running-agents", "Anthropic", "An example of using a persistent record and verifiable handoffs for work that spans sessions."},
			{"Demystifying Evals for AI Agents", "https://www.anthropic.com/research/demystifying-evals-for-ai-agents", "Anthropic", "How to judge an agent’s actions and results with repeatable evaluations."},
			{"Building Effective Agents", "https://www.anthropic.com/research/building-effective-agents", "Anthropic", "A guide to choosing workflows, tool interfaces and feedback loops."},
		}
	case "gettysburg address, opening":
		return []Reference{
			{"Gettysburg Address Exhibition", "https://www.loc.gov/exhibits/gettysburg-address/exhibition-items.html", "Library of Congress", "See the Nicolay and Hay manuscripts and read their transcriptions."},
			{"The Gettysburg Address: Bliss Copy", "https://www.loc.gov/exhibits/gettysburg-address/ext/trans-formal.html", "Library of Congress", "Read the familiar version Lincoln signed and dated."},
			{"Declaration of Independence: A Transcription", "https://www.archives.gov/founding-docs/declaration-transcript", "National Archives", "The 1776 text behind Lincoln’s reference to human equality."},
		}
	case "elaborative interrogation":
		return []Reference{
			{"Improving Students’ Learning With Effective Learning Techniques", "https://acs.ist.psu.edu/ist521/dunloskyRMNW13.pdf", "Psychological Science in the Public Interest", "A research review with a section on elaborative interrogation."},
			{"Strengthening the Student Toolbox", "https://www.aft.org/sites/default/files/media/2014/dunlosky.pdf#page=8", "American Educator", "How to use elaborative interrogation and when it helps."},
			{"Learn How to Study Using Elaboration", "https://www.learningscientists.org/blog/2016/7/7-1", "The Learning Scientists", "Examples of turning facts into questions and connecting ideas."},
			{"Study Strategies: Elaboration", "https://www.youtube.com/watch?v=gQRzW24KrDc", "The Learning Scientists", "A short video that shows how to ask why and connect ideas."},
			{"Elaborative interrogation", "https://en.wikipedia.org/wiki/Elaborative_interrogation", "Wikipedia", "A quick overview of the technique and its research."},
		}
	case "pre-testing effect":
		return []Reference{
			{"The Pretesting Effect: Do Unsuccessful Retrieval Attempts Enhance Learning?", "https://learninglab.uchicago.edu/Pre-Testing_files/RichlandKornellKao.pdf", "Journal of Experimental Psychology: Applied", "Experiments comparing unsuccessful pretesting with additional study time and answer-focused attention."},
			{"Prequestioning and Pretesting Effects", "https://link.springer.com/article/10.1007/s10648-023-09814-5", "Educational Psychology Review", "A review of when pretests work and how their benefits are measured."},
			{"Unsuccessful Retrieval Attempts Enhance Subsequent Learning", "https://bjorklab.psych.ucla.edu/wp-content/uploads/sites/13/2016/07/Kornell_Hays_Bjork_2009_JEP-LMC.pdf", "Journal of Experimental Psychology: Learning, Memory, and Cognition", "Kornell, Hays and Bjork test what happens when people guess before seeing the answer."},
		}
	}
	return nil
}
