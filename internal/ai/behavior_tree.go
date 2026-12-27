package ai

// Node is a behavior tree node; it reports success.
type Node func() bool

// Selector runs children until one succeeds.
func Selector(children ...Node) Node {
	return func() bool {
		for _, c := range children {
			if c() {
				return true
			}
		}
		return false
	}
}

// Sequence runs children until one fails.
func Sequence(children ...Node) Node {
	return func() bool {
		for _, c := range children {
			if !c() {
				return false
			}
		}
		return true
	}
}
