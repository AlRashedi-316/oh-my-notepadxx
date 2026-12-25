use serde::{Deserialize, Serialize};

/// Represents a 0-indexed position within the text buffer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
pub struct CursorPosition {
    /// 0-indexed line number.
    pub line: usize,
    /// 0-indexed column (character offset within the line).
    pub column: usize,
    /// Absolute 0-indexed character offset in the buffer.
    pub char_idx: usize,
}

impl CursorPosition {
    pub fn new(line: usize, column: usize, char_idx: usize) -> Self {
        Self {
            line,
            column,
            char_idx,
        }
    }
}

/// Represents a text selection between an anchor and head position.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Selection {
    pub anchor: CursorPosition,
    pub head: CursorPosition,
}

impl Selection {
    pub fn new(anchor: CursorPosition, head: CursorPosition) -> Self {
        Self { anchor, head }
    }

    pub fn point(pos: CursorPosition) -> Self {
        Self {
            anchor: pos,
            head: pos,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.anchor.char_idx == self.head.char_idx
    }

    pub fn start(&self) -> CursorPosition {
        if self.anchor.char_idx <= self.head.char_idx {
            self.anchor
        } else {
            self.head
        }
    }

    pub fn end(&self) -> CursorPosition {
        if self.anchor.char_idx >= self.head.char_idx {
            self.anchor
        } else {
            self.head
        }
    }

    pub fn char_range(&self) -> std::ops::Range<usize> {
        self.start().char_idx..self.end().char_idx
    }
}

/// A sorted, coalesced collection of non-overlapping selections for multi-cursor editing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct SelectionSet {
    selections: Vec<Selection>,
}

impl SelectionSet {
    /// Creates a normalized `SelectionSet`, sorting by `(start.char_idx, end.char_idx)`
    /// and coalescing overlapping or duplicate selections.
    pub fn new(selections: Vec<Selection>) -> Self {
        let mut set = Self { selections };
        set.normalize();
        set
    }

    /// Creates a `SelectionSet` containing a single selection.
    pub fn single(selection: Selection) -> Self {
        Self {
            selections: vec![selection],
        }
    }

    /// Inserts a selection and re-normalizes to keep selections sorted and non-overlapping.
    pub fn add(&mut self, selection: Selection) {
        self.selections.push(selection);
        self.normalize();
    }

    /// Returns the normalized selections in ascending document order.
    pub fn selections(&self) -> &[Selection] {
        &self.selections
    }

    /// Returns the number of selections in the set.
    pub fn len(&self) -> usize {
        self.selections.len()
    }

    /// Returns `true` if the set contains no selections.
    pub fn is_empty(&self) -> bool {
        self.selections.is_empty()
    }

    /// Returns the primary (first) selection, if any.
    pub fn primary(&self) -> Option<&Selection> {
        self.selections.first()
    }

    fn normalize(&mut self) {
        if self.selections.len() <= 1 {
            return;
        }

        self.selections
            .sort_by_key(|sel| (sel.start().char_idx, sel.end().char_idx));

        let mut merged: Vec<Selection> = Vec::with_capacity(self.selections.len());
        for next in self.selections.drain(..) {
            if let Some(prev) = merged.last_mut() {
                let p_start = prev.start();
                let p_end = prev.end();
                let n_start = next.start();
                let n_end = next.end();

                let overlaps = n_start.char_idx < p_end.char_idx
                    || (n_start.char_idx == p_end.char_idx && (prev.is_empty() || next.is_empty()));

                if overlaps {
                    if prev.is_empty() {
                        *prev = next;
                    } else if n_end.char_idx > p_end.char_idx {
                        *prev = Selection::new(p_start, n_end);
                    }
                    continue;
                }
            }
            merged.push(next);
        }

        self.selections = merged;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pos(char_idx: usize) -> CursorPosition {
        CursorPosition::new(0, char_idx, char_idx)
    }

    #[test]
    fn test_selection_range() {
        let p1 = CursorPosition::new(0, 0, 0);
        let p2 = CursorPosition::new(0, 5, 5);
        let sel = Selection::new(p1, p2);
        assert!(!sel.is_empty());
        assert_eq!(sel.char_range(), 0..5);

        let reverse_sel = Selection::new(p2, p1);
        assert_eq!(reverse_sel.char_range(), 0..5);
        assert_eq!(reverse_sel.start(), p1);
        assert_eq!(reverse_sel.end(), p2);
    }

    #[test]
    fn test_selection_set_sorting_and_deduplication() {
        let empty = SelectionSet::new(Vec::new());
        assert!(empty.is_empty());
        assert_eq!(empty.len(), 0);
        assert_eq!(empty.primary(), None);

        let single = SelectionSet::single(Selection::point(pos(4)));
        assert!(!single.is_empty());
        assert_eq!(single.len(), 1);
        assert_eq!(single.primary(), Some(&Selection::point(pos(4))));

        let set = SelectionSet::new(vec![
            Selection::point(pos(10)),
            Selection::point(pos(2)),
            Selection::point(pos(10)),
            Selection::point(pos(5)),
            Selection::point(pos(2)),
        ]);
        assert_eq!(set.len(), 3);
        assert_eq!(
            set.selections(),
            &[
                Selection::point(pos(2)),
                Selection::point(pos(5)),
                Selection::point(pos(10)),
            ]
        );
        assert_eq!(set.primary(), Some(&Selection::point(pos(2))));
    }

    #[test]
    fn test_selection_set_overlapping_and_adjacent_merging() {
        let mut set = SelectionSet::new(vec![
            Selection::new(pos(10), pos(15)),
            Selection::new(pos(0), pos(5)),
            Selection::new(pos(3), pos(8)),
            Selection::new(pos(2), pos(4)),
            Selection::point(pos(8)),
            Selection::point(pos(10)),
        ]);

        assert_eq!(set.len(), 2);
        assert_eq!(set.selections()[0].char_range(), 0..8);
        assert_eq!(set.selections()[1].char_range(), 10..15);

        // Adjacent non-empty ranges stay distinct (e.g. consecutive search matches).
        let adjacent = SelectionSet::new(vec![
            Selection::new(pos(0), pos(3)),
            Selection::new(pos(3), pos(6)),
        ]);
        assert_eq!(adjacent.len(), 2);
        assert_eq!(adjacent.selections()[0].char_range(), 0..3);
        assert_eq!(adjacent.selections()[1].char_range(), 3..6);

        // Adding a bridging selection coalesces both ranges into one.
        set.add(Selection::new(pos(7), pos(11)));
        assert_eq!(set.len(), 1);
        assert_eq!(set.selections()[0].char_range(), 0..15);
    }

    #[test]
    fn test_selection_set_reverse_orientation() {
        let rev_a = Selection::new(pos(5), pos(2));
        let rev_b = Selection::new(pos(12), pos(9));
        let set = SelectionSet::new(vec![rev_b, rev_a]);

        assert_eq!(set.len(), 2);
        assert_eq!(set.selections()[0], rev_a);
        assert_eq!(set.selections()[1], rev_b);

        // Overlapping reverse selections sort by normalized start and merge cleanly.
        let merged = SelectionSet::new(vec![
            Selection::new(pos(8), pos(4)),
            Selection::new(pos(5), pos(1)),
        ]);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged.selections()[0].char_range(), 1..8);
        assert_eq!(merged.selections()[0].start(), pos(1));
        assert_eq!(merged.selections()[0].end(), pos(8));
    }
}
