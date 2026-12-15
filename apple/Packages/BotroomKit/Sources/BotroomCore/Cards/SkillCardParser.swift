import Foundation

enum SkillCardParser {
  static func cards(_ data: [String: Any]) -> [DecisionCard] {
    let bots = JSON.objects(data["bots"]).compactMap(bot)
    return JSON.objects(data["skillProposals"]).compactMap { card($0, bots: bots) }
  }

  static func card(_ row: [String: Any], bots: [RosterBot] = []) -> DecisionCard? {
    guard let id = JSON.string(row["id"]), let status = JSON.string(row["status"]) else { return nil }
    guard let chatId = JSON.string(row["chatId"]), let ask = ask(row, bots: bots) else {
      return DecisionCardParser.handOff(row, prefix: "skill", need: "Needs you to review a skill")
    }
    return DecisionCard(id: "skill-\(id)", source: .skill, rawId: id, chatId: chatId, created: JSON.date(row["created"]), deadline: JSON.date(row["expiresAt"]),
                        fingerprint: "", revision: 0, status: DecisionCard.Status(status), intent: nil, content: .skill(ask))
  }

  private static func ask(_ row: [String: Any], bots: [RosterBot]) -> SkillAsk? {
    guard let now = version(row), let scope = row["scope"] as? [String: Any], let all = scope["all"] as? Bool, let chosen = scope["bots"] as? [String: Bool] else { return nil }
    var before: SkillVersion?
    if let updates = row["updates"], !(updates is NSNull) {
      guard let saved = (updates as? [String: Any]).flatMap(version) else { return nil }
      before = saved
    }
    let draft = SkillEdit(name: now.name, description: now.description, body: now.body, files: now.files, scope: SkillScope(all: all, bots: chosen))
    return SkillAsk(draft: draft, before: before, bots: bots)
  }

  private static func version(_ row: [String: Any]) -> SkillVersion? {
    guard let name = JSON.string(row["name"]), let description = JSON.string(row["description"]), let body = JSON.string(row["body"]),
          let listed = row["files"] as? [Any] else { return nil }
    let files = listed.compactMap { item -> SkillFile? in
      guard let file = item as? [String: Any], let path = JSON.string(file["path"]), let text = file["text"] as? String else { return nil }
      return SkillFile(path: path, text: text)
    }
    return files.count == listed.count ? SkillVersion(name: name, description: description, body: body, files: files) : nil
  }

  private static func bot(_ row: [String: Any]) -> RosterBot? {
    guard let id = JSON.string(row["id"]), let name = JSON.string(row["name"]) else { return nil }
    let face = (row["face"] as? [String: Any]).flatMap { try? JSONSerialization.data(withJSONObject: $0) }.flatMap { try? JSONDecoder().decode(FaceRecord.self, from: $0) }
    return RosterBot(id: id, name: name, face: face)
  }
}
