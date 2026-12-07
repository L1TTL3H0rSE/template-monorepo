const input = document.querySelector("#name");

input.addEventListener("input", () => {
  input.closest(".text-field").removeAttribute("invalid");
  input.removeAttribute("aria-invalid");
  input.setAttribute("aria-describedby", "name-instruction");
  document.querySelector("#name-error").hidden = true;
});
