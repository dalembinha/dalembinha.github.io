(function () {
  const root = document.querySelector("#financeiro-app");
  if (!root) return;

  const frame = root.querySelector("[data-financeiro-frame]");
  const objectUrls = new Map();
  let pageMap = new Map();
  let assetMap = new Map();
  let currentPath = "index.html";
  let pendingHash = "";
  let releasePage = () => {};

  function b64ToBytes(value) {
    const raw = atob(value);
    const bytes = new Uint8Array(raw.length);
    for (let index = 0; index < raw.length; index += 1) {
      bytes[index] = raw.charCodeAt(index);
    }
    return bytes;
  }

  async function decryptVault(vault, password) {
    const encoder = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      encoder.encode(password),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    const key = await crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: b64ToBytes(vault.salt),
        iterations: vault.iterations,
        hash: vault.hash || "SHA-256"
      },
      keyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64ToBytes(vault.iv) },
      key,
      b64ToBytes(vault.data)
    );
    if (vault.version === 2) {
      const stream = new Blob([plain]).stream().pipeThrough(new DecompressionStream("gzip"));
      return new Response(stream).json();
    }
    return JSON.parse(new TextDecoder().decode(plain));
  }

  function normalizedPath(value, basePath) {
    if (!value || value.startsWith("#")) return null;
    if (/^(mailto:|tel:|blob:|data:|javascript:)/i.test(value)) return null;
    try {
      const resolved = new URL(value, `https://financeiro.local/${basePath}`);
      if (resolved.origin !== "https://financeiro.local") return null;
      const path = decodeURIComponent(resolved.pathname.replace(/^\/+/, ""));
      return path || "index.html";
    } catch (error) {
      return null;
    }
  }

  function blobUrl(asset) {
    if (objectUrls.has(asset.path)) return objectUrls.get(asset.path);
    const blob = new Blob([b64ToBytes(asset.data)], {
      type: asset.mime || "application/octet-stream"
    });
    const url = URL.createObjectURL(blob);
    objectUrls.set(asset.path, url);
    return url;
  }

  async function decryptMedia(asset) {
    const {file, key, iv} = asset.media;
    if (!/^[a-f0-9]{64}\.bin$/.test(file)) throw new Error("Arquivo de mídia inválido");
    const base = new URL(root.dataset.vaultUrl, document.baseURI);
    const response = await fetch(new URL("media/" + file, base), {
      mode: "same-origin", credentials: "omit", cache: "force-cache"
    });
    if (!response.ok) throw new Error("Imagem indisponível");
    const secret = await crypto.subtle.importKey("raw", b64ToBytes(key), "AES-GCM", false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt(
      {name: "AES-GCM", iv: b64ToBytes(iv)}, secret, await response.arrayBuffer()
    );
    return URL.createObjectURL(new Blob([plain], {type: asset.mime}));
  }

  function watchMedia(doc, path) {
    const urls = new Map();
    const selector = "img[data-vault-src]";
    function load(value) {
      const asset = assetMap.get(normalizedPath(value, path));
      if (!asset) return Promise.reject(new Error("Imagem ausente"));
      if (!asset.media) return Promise.resolve(blobUrl(asset));
      const id = asset.media.file;
      if (!urls.has(id)) {
        urls.set(id, decryptMedia(asset).catch(error => {
          urls.delete(id);
          throw error;
        }));
      }
      return urls.get(id);
    }

    const visible = new frame.contentWindow.IntersectionObserver(entries => {
      for (const {isIntersecting, target} of entries) {
        if (!isIntersecting || !target.isConnected) continue;
        visible.unobserve(target);
        load(target.dataset.vaultSrc).then(url => {
          if (target.isConnected) target.src = url;
        }).catch(() => { target.alt = "Imagem indisponível"; });
      }
    }, {rootMargin: "100px"});
    function observe(node) {
      if (node.matches?.(selector)) visible.observe(node);
      node.querySelectorAll?.(selector).forEach(img => visible.observe(img));
    }
    // O financeiroDB recria as listas ao filtrar e ao trocar de versão.
    const changes = new MutationObserver(records => {
      for (const record of records) record.addedNodes.forEach(observe);
    });
    changes.observe(doc.body, {childList:true, subtree:true});
    observe(doc);

    doc.addEventListener("click", async event => {
      const link = event.target.closest("[data-vault-href]");
      if (!link) return;
      // A ficha já tem um diálogo próprio para ampliar a foto carregada.
      if (link.matches(".photo-zoom") && link.querySelector("img")?.src.startsWith("blob:")) return;
      event.preventDefault();
      event.stopPropagation();
      const dialog = doc.createElement("dialog");
      const close = doc.createElement("button");
      close.textContent = "Fechar";
      close.onclick = () => dialog.close();
      const status = doc.createElement("p");
      status.textContent = "Abrindo imagem…";
      dialog.append(close, status);
      doc.body.append(dialog);
      dialog.addEventListener("close", () => dialog.remove(), {once:true});
      dialog.showModal();
      try {
        const url = await load(link.dataset.vaultHref);
        if (!dialog.open) return;
        const image = doc.createElement("img");
        image.src = url;
        image.alt = link.textContent.trim() || "Imagem do produto";
        image.style.cssText = "display:block; max-width:80vw; max-height:75vh; object-fit:contain";
        const enlarge = doc.createElement("a");
        enlarge.href = url;
        enlarge.target = "_blank";
        enlarge.rel = "noopener";
        enlarge.append(image);
        status.replaceWith(enlarge);
      } catch {
        status.textContent = "Não foi possível abrir a imagem. Confira a conexão e tente novamente.";
      }
    }, true);
    return () => {
      visible.disconnect();
      changes.disconnect();
      urls.forEach(promise => promise.then(url => URL.revokeObjectURL(url), () => {}));
      urls.clear();
    };
  }

  function prepareHtml(path, search) {
    const page = pageMap.get(path);
    if (!page) throw new Error(`Pagina nao encontrada no vault: ${path}`);
    const doc = new DOMParser().parseFromString(page.html || "", "text/html");
    doc.documentElement.dataset.vaultAssets = "1";
    doc.documentElement.dataset.vaultSearch = search;

    doc.querySelectorAll("[src]").forEach((element) => {
      const assetPath = normalizedPath(element.getAttribute("src"), path);
      const asset = assetPath ? assetMap.get(assetPath) : null;
      if (asset?.media) {
        element.dataset.vaultSrc = element.getAttribute("src");
        element.removeAttribute("src");
      } else if (asset) element.setAttribute("src", blobUrl(asset));
    });

    doc.querySelectorAll("link[href]").forEach((element) => {
      const assetPath = normalizedPath(element.getAttribute("href"), path);
      const asset = assetPath ? assetMap.get(assetPath) : null;
      if (asset?.media) element.remove();
      else if (asset) element.setAttribute("href", blobUrl(asset));
    });

    doc.querySelectorAll("a[href]").forEach((anchor) => {
      const href = anchor.getAttribute("href");
      const pagePath = normalizedPath(href, path);
      if (assetMap.get(pagePath)?.media) {
        anchor.dataset.vaultHref = href;
        anchor.setAttribute("href", "#");
        return;
      } else if (assetMap.has(pagePath)) {
        anchor.setAttribute("href", blobUrl(assetMap.get(pagePath)));
        return;
      }
      if (!pagePath || !pageMap.has(pagePath)) return;
      anchor.dataset.financeiroPath = pagePath;
      anchor.dataset.financeiroSearch = anchor.search;
      anchor.setAttribute("href", href.includes("#") ? href.slice(href.indexOf("#")) : "#");
    });

    return "<!doctype html>\n" + doc.documentElement.outerHTML;
  }

  function renderPage(path, hash = "", search = "") {
    const wanted = pageMap.has(path) ? path : "index.html";
    currentPath = wanted;
    pendingHash = hash;
    releasePage();
    frame.srcdoc = prepareHtml(wanted, search);
    frame.scrollIntoView({ block: "nearest" });
  }

  frame.addEventListener("load", function () {
    const doc = frame.contentDocument;
    if (!doc || !doc.documentElement.dataset.vaultAssets) return;
    releasePage = watchMedia(doc, currentPath);
    frame.title = doc.title ? `${doc.title} protegido` : "financeiroDB protegido";
    if (pendingHash) {
      frame.contentWindow.location.hash = pendingHash;
      pendingHash = "";
    }
    doc.addEventListener("click", function (event) {
      const anchor = event.target.closest("a[href]");
      if (!anchor || anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href");
      const wanted = anchor.dataset.financeiroPath || normalizedPath(href, currentPath);
      if (pageMap.has(wanted)) {
        event.preventDefault();
        renderPage(wanted, anchor.hash, anchor.dataset.financeiroSearch ?? anchor.search);
      } else if (href.startsWith("#") && anchor.hash) {
        // No srcdoc, a base de um link como #gas é a página externa do Dalemba.
        // Mude só o fragmento do app, inclusive nos links gerados pelo ranking.
        event.preventDefault();
        frame.contentWindow.location.hash = anchor.hash;
      }
    }, true);
  });

  async function fetchVault() {
    const urls = [root.dataset.vaultUrl, "/static/financeiro/vault.json"].filter(Boolean);
    let lastError = "";
    for (const url of urls) {
      try {
        const response = await fetch(url, { cache: "no-store", credentials: "omit", mode: "same-origin" });
        if (!response.ok) {
          lastError = `HTTP ${response.status}`;
          continue;
        }
        return response.json();
      } catch (error) {
        lastError = `${error.name}: ${error.message}`;
      }
    }
    throw new Error(lastError || "falha de rede");
  }

  root.querySelector("[data-login-form]").addEventListener("submit", async function (event) {
    event.preventDefault();
    const form = event.currentTarget;
    const status = root.querySelector("[data-login-status]");
    const password = form.elements.password.value.trim();
    status.textContent = "Descriptografando...";
    try {
      const vault = await fetchVault();
      if (vault.version === 2 && !window.DecompressionStream) {
        status.textContent = "Atualize o navegador para abrir o arquivo compactado.";
        return;
      }
      let payload;
      try {
        payload = await decryptVault(vault, password);
      } catch (error) {
        status.textContent = "Senha não confere com o Financeiro publicado.";
        return;
      }

      pageMap = new Map((payload.pages || []).map((page) => [page.path, page]));
      assetMap = new Map((payload.assets || []).map((asset) => [asset.path, asset]));
      if (!pageMap.has(payload.entry_path || "index.html")) {
        throw new Error("pagina inicial ausente do vault");
      }

      form.reset();
      root.querySelector("[data-lock-screen]").hidden = true;
      root.querySelector("[data-private-area]").hidden = false;
      const productCount = [...pageMap.keys()].filter((path) => path.startsWith("produtos/")).length;
      root.querySelector("[data-financeiro-summary]").textContent =
        `${pageMap.size} páginas · ${productCount} produtos`;
      renderPage(payload.entry_path || "index.html");
    } catch (error) {
      status.textContent = `Não foi possível carregar o Financeiro: ${error.message}`;
    }
  });

  window.addEventListener("beforeunload", function () {
    releasePage();
    objectUrls.forEach((url) => URL.revokeObjectURL(url));
    objectUrls.clear();
  });
})();
