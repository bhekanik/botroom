let shown = false;
let requested = false;

export function requestSearchFocus() {
  requested = !shown;
}

export function searchFieldRef(field: HTMLInputElement) {
  shown = true;
  if (requested) {
    requested = false;
    field.focus();
  }
  return () => {
    shown = false;
  };
}
