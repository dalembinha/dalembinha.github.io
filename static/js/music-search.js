(function () {
  const form = document.querySelector(".music-search");
  const directory = document.getElementById("music-directory");
  const status = document.getElementById("music-search-status");
  if (!form || !directory || !status) return;

  const input = form.elements.q;
  const clearButton = form.querySelector(".music-search-clear");
  const initialSummary = status.textContent;

  function wordsOf(text) {
    return text.toLowerCase().normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/['’]/g, "")
      .replace(/&/g, " e ")
      .match(/[\p{L}\p{N}]+/gu) || [];
  }

  const groups = Array.from(directory.querySelectorAll(".tab-group"), section => {
    const groupName = section.querySelector("h2").textContent;
    const songs = Array.from(section.querySelectorAll(".tab-directory li"), row => ({
      row,
      words: wordsOf(groupName + " " + row.textContent)
    }));
    return { section, count: section.querySelector(".count-pill"), songs };
  });
  const songs = groups.flatMap(group => group.songs);

  // Compare the suffixes after the first difference. Allow one edit or a swapped pair.
  function matchesTypo(term, word) {
    if (term.length < 4 || Math.abs(term.length - word.length) > 1) return false;

    let index = 0;
    while (index < term.length && term[index] === word[index]) index++;

    if (term.length < word.length) return term.slice(index) === word.slice(index + 1);
    if (term.length > word.length) return term.slice(index + 1) === word.slice(index);
    if (term.slice(index + 1) === word.slice(index + 1)) return true;
    return term[index] === word[index + 1] && term[index + 1] === word[index] &&
      term.slice(index + 2) === word.slice(index + 2);
  }

  function findSongs(terms, allowTypos) {
    return new Set(songs.filter(song => terms.every(term =>
      song.words.some(word => word.includes(term) || (allowTypos && matchesTypo(term, word)))
    )));
  }

  function songCount(count) {
    return count === 1 ? "1 música" : count + " músicas";
  }

  function searchSummary(count, approximate) {
    if (!count) return "Nenhuma música encontrada. Tente outro título ou artista.";
    if (approximate) return count === 1 ? "1 resultado aproximado." : count + " resultados aproximados.";
    return count === 1 ? "1 música encontrada." : count + " músicas encontradas.";
  }

  function updateSearch() {
    const terms = wordsOf(input.value);
    let matches = findSongs(terms, false);
    const approximate = terms.length > 0 && matches.size === 0;
    if (approximate) matches = findSongs(terms, true);

    for (const group of groups) {
      let count = 0;
      for (const song of group.songs) {
        const visible = matches.has(song);
        song.row.toggleAttribute("hidden", !visible);
        if (visible) count++;
      }
      group.section.toggleAttribute("hidden", count === 0);
      const label = songCount(count);
      if (group.count.textContent !== label) group.count.textContent = label;
    }

    const message = terms.length ? searchSummary(matches.size, approximate) : initialSummary;
    if (status.textContent !== message) status.textContent = message;
    directory.hidden = matches.size === 0;
    clearButton.hidden = !input.value;
  }

  function rememberSearch() {
    if (history.state?.musicQuery !== input.value) {
      history.replaceState({ ...history.state, musicQuery: input.value }, "");
    }
  }

  function clearSearch() {
    input.value = "";
    updateSearch();
    rememberSearch();
    input.focus();
  }

  input.addEventListener("input", updateSearch);
  input.addEventListener("change", rememberSearch);
  directory.addEventListener("click", rememberSearch);
  clearButton.addEventListener("click", clearSearch);
  input.addEventListener("keydown", event => {
    if (event.key === "Escape" && input.value) {
      event.preventDefault();
      clearSearch();
    }
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    directory.querySelector("li:not([hidden]) a")?.focus();
  });

  input.value = history.state?.musicQuery || "";
  updateSearch();
  form.closest(".music-list-tools").hidden = false;
})();
