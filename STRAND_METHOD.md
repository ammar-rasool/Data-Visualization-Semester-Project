# How the strand effect works

1. Convert each airport's longitude and latitude to map coordinates.
2. Draw a quadratic curve between the two airports.
3. Find the unit vector perpendicular to the route.
4. Move the curve's control point left of the travel direction.
5. Estimate volume as sampled flights multiplied by 50.
6. Divide that estimate by 50 to choose a strand count.
7. Clamp the count so it stays between 1 and 12.
8. Place each strand at a small lane offset from the curve.
9. Add a gentle sine wave along the perpendicular direction.
10. Multiply the offset by `sin(πt)` so both ends meet at zero.
11. Give each strand a different phase to suggest a loose braid.
12. Draw each strand three times: glow, body, then a thin core.
13. Strands show estimated route volume, not individual flights.
14. Fewer than 30 sampled flights use the neutral color instead.
