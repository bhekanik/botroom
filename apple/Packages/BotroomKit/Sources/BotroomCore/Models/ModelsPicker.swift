import Foundation

extension ModelsSnapshot {
  public var hasSubscriptionModels: Bool { models.contains(where: \.isSubscription) }

  public var pickerRows: [PickerRow] {
    models.filter { $0.isSubscription && $0.curated }.map { PickerRow(id: $0.ref.model, label: $0.name, on: $0.visible) }
  }

  public var olderPickerRows: [PickerRow] {
    models.filter { $0.isSubscription && $0.older && !$0.curated }.map { PickerRow(id: $0.ref.model, label: $0.name, on: $0.visible) }
  }

  public func showing(_ id: String, _ on: Bool) -> ModelsChange? {
    guard let picker, let model = models.first(where: { $0.isSubscription && $0.ref.model == id }) else { return nil }
    var show = picker.show, hide = picker.hide
    if model.curated {
      if on { hide.remove(id) } else { hide.insert(id) }
    } else if on { show.insert(id) } else { show.remove(id) }
    return .picker(show: show, hide: hide)
  }
}
