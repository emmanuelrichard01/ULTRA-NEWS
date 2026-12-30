package store

import "testing"

func TestComputeNextFetchMinutesAdaptiveTiers(t *testing.T) {
	cases := []struct {
		tier   string
		base   int
		streak int
		want   int
	}{
		{"wire", 5, 0, 5},
		{"wire", 30, 0, 5},     // wire capped at 5m base
		{"wire", 5, 3, 8},      // 1.5x backoff after 3 unchanged polls
		{"wire", 5, 6, 10},     // 2.0x backoff after 6 unchanged polls
		{"newsroom", 15, 0, 15},
		{"newsroom", 15, 4, 23},
		{"newsroom", 15, 8, 30},
		{"primary", 60, 0, 60},
		{"primary", 15, 0, 60}, // primary floor 60m
		{"primary", 60, 6, 120},
	}
	for _, tc := range cases {
		got := ComputeNextFetchMinutes(tc.tier, tc.base, tc.streak)
		if got != tc.want {
			t.Errorf("ComputeNextFetchMinutes(%q, %d, %d) = %d, want %d",
				tc.tier, tc.base, tc.streak, got, tc.want)
		}
	}
}
