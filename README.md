# CampusNav — Smart Indoor Navigation & Emergency Evacuation Route Optimizer

A mobile-first, installable B.Tech Computer Science mini project that models multi-floor college buildings as live weighted graphs and uses **Dijkstra's shortest-path algorithm** for everyday navigation, strict wheelchair-accessible routing, voice commands, custom floor plan editing, Google Maps outdoor-to-indoor arrival, and dynamic emergency evacuation.

> **Safety Notice:** This application is an academic simulation and prototype. All indoor layouts, emergency contacts, fire hazards, and evacuation paths are simulated. Do not rely on it as a certified life-safety or fire-evacuation system.

## Floor plan review on Windows

Use Node 24 and Windows PowerShell 5.1 with the Windows OCR language capability for your drawings. Keep plan-reader.ps1 beside server.ts. No external OCR service or additional npm dependency is used. This project uses the Express server for uploads and analysis. Vite preview alone cannot process plans.

1. Install the dependencies with `npm.cmd install` if node_modules is missing. Run `npm.cmd run dev` from the project directory. For production run `npm.cmd run build` followed by `npm.cmd start`. The default port is 3199. On Windows, double-click Start-CampusNav.cmd and keep its window open.
2. Configure Firebase authentication and the named database from firebase-applet-config.json. Deploy the updated firestore.rules to that database before saving blocked paths. The existing verified bootstrap administrator and verified users with an admins/{uid} document can manage plans. Keep bootstrap settings in server.ts and the rules aligned.
3. Use persistent storage for uploads/ and back it up with Firestore. Files remain available by URL to map viewers. Use only plans approved for sharing. A replacement keeps the previous file on disk. PDF page previews also need storage.
4. Open Review floor plans as an administrator. Create a draft building and select a floor. Upload PNG, JPEG or PDF up to 10 MB. Analysis starts automatically. To change the page, select a PDF page and click Analyse plan. Repeat for each floor. The original stays separate from the rendered preview. SVG supports manual editing.
5. Pick Start and Destination to preview a route through the drawing. Distances are estimates based on consistent printed room areas. If unavailable, calibrate with a known straight-line distance between two markers. Check each bend, doorway and endpoint before choosing Verify & save path. Previous unconnected scan markers can be shown separately. Inspect dashed suggestions. Approve and edit each valid space or reject it. Unapproved suggestions are temporary. Scores indicate combinations of evidence such as text and enclosure, not calibrated probabilities. Check for missing locations and misleading symbols. Stair treads and crossed shafts are hypotheses. Ramps rely on labels or manual entry.
6. Verify the dashed segments through each proposed opening and supply both measured distances. Place corridor junctions at bends. Use Connect Path across floor tabs for matching vertical markers. Verify wheelchair access on each node and link separately. Select a marker to edit distances or block paths. Review the graph before publishing. Edits to a published building are live, so unpublish before revising a layout.
7. The detector assumes dark, mostly horizontal and vertical walls on a light background. Rotated drawings, furniture, door swings, faint scans and labels spanning rooms can cause misses and false positives. Analysis caps suggestions at 150 and raster decoding at 40 megapixels. Use manual tracing for complex geometry. Routes depend on reviewed links and measured distances. The application cannot certify wall clearance or emergency suitability.

Run `npm.cmd test` and `npm.cmd run lint`. The Windows integration test generates a labelled drawing, sends it through Express over a named pipe, checks OCR and door detection, closes the gaps and checks for false doors. Firebase responses are mocked. Test live permissions, persistence after reload and mobile interactions separately before deployment.

## Key Features

- **Mobile-First Responsive Shell & PWA**: Bottom navigation bar on phones, collapsible sidebar on desktops, smooth page transitions, custom SVG/PNG icons, Web App Manifest, offline service worker caching (`vite-plugin-pwa`), and in-app install prompts.
- **Complete Dark Mode**: Light, Dark, and System Default themes persisted in `localStorage` and mirrored across every page, form, and SVG floor plan.
- **Multi-Building Floor Plan Manager (Admin)**:
  - Add, edit, switch, and delete buildings (with inline confirmation).
  - Add/delete floors per building and upload SVG, PNG, JPG, or PDF floor plans with live preview.
  - Interactive node & edge editor: place rooms/junctions/ramps/lifts/exits, drag markers to reposition, connect edges with distance & accessibility rules, and validate graph integrity before publishing.
- **Touch Gesture Controls on Maps**: Pinch to zoom, drag to pan, double-tap to zoom, swipe left/right to change floors, tap a room for details, and long-press to set a destination.
- **Voice Commands & Speech Feedback**: Web Speech API microphone input with fuzzy location matching (`"Navigate to Library"`, `"Take me to Classroom 201"`, `"Enable wheelchair mode"`, `"Find the nearest emergency exit"`, `"Switch to first floor"`, `"Stop navigation"`), spoken confirmations, optional step-by-step playback, and a manual text fallback box.
- **Hardened Wheelchair-Accessible Routing**: Strictly excludes staircases, inaccessible corridors, stair-only nodes, and blocked elevators/ramps *before* edge relaxation in Dijkstra. Never silently falls back to stairs.
- **Google Maps Outdoor-to-Indoor Transition**:
  - **Stage 1 (Outdoor)**: `@vis.gl/react-google-maps` with `AdvancedMarker` and `Route.computeRoutes()` (`useMapsLibrary('routes')`), consent-based browser Geolocation, demo origins, and external Google Maps link.
  - **Stage 2 (Indoor)**: Building entrance handoff, QR code check-in tester (`CAMPUSNAV:<building>:<node>` and `?building=&loc=` deep links), plus honest adapter hooks for future BLE beacons and Wi-Fi fingerprinting.
- **Emergency Evacuation & Rescue Support Mode**: Evaluates all exits dynamically around blocked corridors and fire hazards. When no verified safe exit is reachable, route lines are removed and shelter-in-place guidance is shown.

## Testing & Verification

Run the pure logic unit tests (Dijkstra routing, strict wheelchair accessibility, graph validation, voice parser, QR check-in):

```bash
npm.cmd test
```

Build and lint:

```bash
npm run build
npm run lint
```

## Environment Variables

Configure `VITE_GOOGLE_MAPS_API_KEY` for live Stage 1 outdoor maps (see `.env.example`). When omitted, Stage 1 gracefully displays an external Google Maps directions button while Stage 2 indoor navigation remains fully functional.
