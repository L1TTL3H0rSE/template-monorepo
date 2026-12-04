const example = document.querySelector("[data-artifact-body] #open-example");
if (example) {
  example.href = "../../opendesign-build/frame.html?frame=screens%2Fcharacters%2Flist";
  example.removeAttribute("role");
  example.removeAttribute("aria-disabled");
}

const error = document.querySelector(".error-page");
if (error && new URLSearchParams(location.search).get("state") === "500") {
  error.dataset.state = "500";
  error.querySelector(".error-page__code").textContent = "500";
  error.querySelector(".error-page__title").textContent = "Что-то пошло не так";
}
