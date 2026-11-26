============================================================
 DROP-IN MAPS FOLDER
============================================================

Put any map model (.glb file) into THIS folder and it appears
on the map-vote screen by itself — no code editing needed.
Works on localhost and on the cloudflare tunnel.
Just refresh the page after adding a file (or open the menu
again) and the new card is there.

WHAT THE MAP NEEDS
------------------
The game reads markers BY NAME from inside the GLB, same as
every existing map:

  - spawn markers: empty objects named
        blue, blue.001, blue.002, ...   -> team blue starts
        red, red.001, ...               -> team red starts
    If a map has none, the game invents spawns automatically
    (two ends of the arena) so it never breaks.

  - flags (Steal The Flag): empty objects named
        flag, flag.001, ...             -> one flag per base
    Needed for the flag mode; other modes ignore them.

  - bases (Base Defend): bluebase / redbase nodes
    Optional; auto-placed if missing.

HOW BIG IT LOADS
----------------
Default scale is 120, the same as all the maps in the game,
and the arena boundary is measured from the model itself.
Your Blender export with meter-scale terrain will land at a
sensible size.

If a map feels too big or cramped, add a sidecar file with
the SAME name as the .glb, ending in .json, next to it:

    mymap.glb
    mymap.json

with any of these fields:

    {
      "name": "My Ridge",
      "desc": "one-line text on the vote card",
      "scale": 140,
      "worldHalf": 460,
      "preview": "thumb.jpg"
    }

  scale      bigger number = bigger world (default 120)
  worldHalf  size of the invisible arena wall (auto-measured
             from the model if you leave it out)
  preview    a .jpg/.png in this folder shown on the card
             instead of the colored gradient

Remove the .json sidecar (or a key) at any time — it is read
fresh from disk each time. Deleting a .glb from this folder
simply removes its card.
