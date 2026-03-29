'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// fountainParser — converts Fountain screenplay text into an array of scene
// objects shaped by projectStore.createScene.
//
// Pure function: no I/O, no Electron deps. Input string in, scene array out.
// ─────────────────────────────────────────────────────────────────────────────

const { Fountain } = require('fountain-js');
const { createScene } = require('./projectStore');

// Matches the INT/EXT/EST/I/E prefix at the start of a cleaned scene heading.
// Used to strip it before splitting on ' - ' for location / timeOfDay.
const HEADING_PREFIX_RE = /^(?:int(?:\.?\/ext)?|ext(?:\.?\/int)?|i(?:\.?\/e)|est)\.?\s+/i;

/**
 * Extract location and timeOfDay from a cleaned scene heading string.
 * e.g. "EXT. HARBOUR - DAWN"  → { location: "HARBOUR", timeOfDay: "DAWN" }
 *      "INT. CABIN"           → { location: "CABIN",   timeOfDay: "" }
 *      ".VOID"                → { location: "VOID",    timeOfDay: "" }
 */
function parseHeadingMeta(heading) {
  const h    = String(heading || '').trim();
  const rest = h.replace(HEADING_PREFIX_RE, '');
  const sep  = rest.lastIndexOf(' - ');
  return {
    location:  sep !== -1 ? rest.slice(0, sep).trim() : rest.trim(),
    timeOfDay: sep !== -1 ? rest.slice(sep + 3).trim() : '',
  };
}

/**
 * Takes raw Fountain file text and returns an array of fully-formed scene
 * objects ready to be stored in project.scenes.
 *
 * Each scene is the result of projectStore.createScene augmented with:
 *   - actionText    populated from action/centered tokens
 *   - location      extracted from the heading
 *   - timeOfDay     extracted from the heading
 *   - characters    array of character names that speak in the scene (deduped)
 *   - pageRange     set only when page_break tokens are present in the script
 *   - sceneNumber   overridden with the explicit #N# value when present
 *
 * @param {string} fountainText
 * @returns {object[]}
 */
function parseFountain(fountainText) {
  if (!fountainText || typeof fountainText !== 'string') return { scenes: [], warnings: [] };

  const fountain = new Fountain();
  const { tokens } = fountain.parse(fountainText, /* getTokens */ true);

  if (!tokens || tokens.length === 0) return { scenes: [], warnings: [] };

  // Only populate pageRange when the script actually contains page breaks.
  const hasPageBreaks = tokens.some(t => t.type === 'page_break');

  const scenes           = [];
  let sceneIndex         = 0;     // 0-based counter for createScene id/sceneNumber
  let currentScene       = null;  // scene object being built
  let currentPage        = 1;     // increments at each page_break token
  let sceneStartPage     = 1;     // page number when the current scene opened
  let hasAnyExplicitNum  = false; // true once we see a heading with an explicit #N# number

  // Page of the last content token (action/centered/character) seen in the
  // current scene. Used to compute pageRange: inter-scene page breaks should
  // not extend the preceding scene's range onto the next page.
  let sceneLastContentPage = 1;

  function finaliseScene() {
    if (!currentScene) return;
    currentScene.actionText = currentScene.actionText.trim();
    if (hasPageBreaks) {
      // Use sceneLastContentPage as the end boundary so that a page break
      // occurring between two scenes (after the scene's content, before the
      // next heading) doesn't incorrectly extend the closed scene's range.
      const endPage = sceneLastContentPage;
      currentScene.pageRange = sceneStartPage === endPage
        ? String(sceneStartPage)
        : `${sceneStartPage}-${endPage}`;
    }
    scenes.push(currentScene);
    currentScene = null;
  }

  for (const token of tokens) {
    switch (token.type) {

      case 'scene_heading': {
        finaliseScene();

        // token.text has #N# stripped but may have trailing whitespace from
        // the scene_number regex replace — trim before use.
        const rawHeading = (token.text || '').trim();
        const sc         = createScene(rawHeading, sceneIndex);

        // Add characters field (not in projectStore.createScene base shape).
        sc.characters = [];

        // Override sceneNumber when the heading had an explicit #N# marker.
        if (token.scene_number) {
          sc.sceneNumber = String(token.scene_number).trim();
          hasAnyExplicitNum = true;
        }

        // Populate location and timeOfDay from the heading text.
        const meta   = parseHeadingMeta(rawHeading);
        sc.location  = meta.location;
        sc.timeOfDay = meta.timeOfDay;

        // createScene detects INT/EXT via startsWith; also handle EST (establishing).
        if (sc.intExt === null && /^est\./i.test(rawHeading)) {
          sc.intExt = 'EXT';
        }

        currentScene         = sc;
        sceneStartPage       = currentPage;
        sceneLastContentPage = currentPage; // reset to scene-open page
        sceneIndex++;
        break;
      }

      case 'action':
      case 'centered': {
        if (currentScene && token.text) {
          currentScene.actionText = currentScene.actionText
            ? `${currentScene.actionText}\n${token.text}`
            : token.text;
          sceneLastContentPage = currentPage;
        }
        break;
      }

      case 'character': {
        if (currentScene && token.text) {
          const name = token.text.trim();
          if (name && !currentScene.characters.includes(name)) {
            currentScene.characters.push(name);
          }
          sceneLastContentPage = currentPage;
        }
        break;
      }

      case 'page_break': {
        currentPage++;
        break;
      }

      default:
        break;
    }
  }

  finaliseScene();

  const warnings = [];
  if (scenes.length > 0 && !hasAnyExplicitNum) {
    warnings.push('Scene numbers not found — scenes have been auto-numbered');
  }

  return { scenes, warnings };
}

module.exports = { parseFountain };
