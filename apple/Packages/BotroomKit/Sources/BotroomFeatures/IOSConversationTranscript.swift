#if os(iOS)
import BotroomCore
import BotroomDesign
import BotroomFaces
import SwiftUI
import UIKit

enum ScrollVisibilityEvent { case began, moved, ended }

struct IOSConversationTranscript: View {
  let conversation: ConversationStore
  let bot: RosterBot
  let live: Bool
  let composer: ComposerStore?
  var reply: ((TranscriptMessage) -> Void)? = nil
  let working: Bool
  let rows: [TranscriptRow]
  var calendar: Calendar = .current
  var actions: MessageActionContext? = nil
  var showingStatus = false
  var acknowledgement: String? = nil
  let rowContent: (TranscriptRow) -> AnyView
  var visibilityChanged: () -> Void = {}
  var scrollVisibility: (ScrollVisibilityEvent) -> Void = { _ in }
  let outgoingContent: (OutgoingMessage) -> AnyView
  var stopNotice: StopNotice? = nil
  var doctor: DoctorLineState? = nil
  let statusContent: () -> AnyView
  @State private var place = ScrollPlace(nearTop: false, nearBottom: true, farFromBottom: false)
  @State private var newBelow = false
  @State private var jumpRequest = 0
  @ReducedMotion private var reduceMotion
  @AppStorage(AccentPreference.storageKey) private var accent = AccentPreference.bot
  @Environment(\.colorScheme) private var scheme
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.facesPaused) private var facesPaused
  @Environment(\.faceArrivalEpoch) private var arrivalEpoch
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.messageImageAccess) private var imageAccess
  @Environment(\.outputOpener) private var outputOpener
  @Environment(\.openURL) private var openURL
  #if DEBUG
  @Environment(\.transcriptScrollProbe) private var probe
  #endif

  private var items: [TranscriptCollectionItem] {
    var result: [TranscriptCollectionItem] = []
    if conversation.window?.hasEarlier == true { result.append(.earlier(conversation.loadingEarlier)) }
    result += rows.map(TranscriptCollectionItem.row)
    if let text = conversation.window?.liveText { result.append(.live(text)) }
    if let stopNotice { result.append(.stopNotice(stopNotice)) }
    result += (composer?.outgoing ?? []).map(TranscriptCollectionItem.outgoing)
    result.append(.status)
    return result
  }

  private var controls: TranscriptCollectionControls {
    let retry = rows.reduce(into: [String: TranscriptRetryControl]()) { result, row in
      if case .message(let message) = row, message.failure != nil {
        result[message.id] = TranscriptRetryControl(retryable: composer?.replyRetry.isRetryableFailure(message) ?? false,
                                                   enabled: composer?.replyRetry.canRetry(message) ?? false,
                                                   busy: composer?.replyRetry.busy ?? false,
                                                   moment: .of(message, in: conversation.window?.messages ?? [], working: working))
      }
    }
    let stopDisabled: Bool
    if let composer {
      stopDisabled = !live || composer.stopPressed || composer.stopping || composer.busy || composer.recovering
        || composer.replyRetry.busy || composer.replyRetry.awaitingRun
        || composer.recoverable.contains(where: { $0.state == .unknown }) || composer.activeRunId() == nil
    } else {
      stopDisabled = true
    }
    return TranscriptCollectionControls(
      hasComposer: composer != nil, stopping: composer?.stopping ?? false,
      awaitingReply: composer?.awaitingReply ?? false, hasDraft: composer?.trimmedIsEmpty == false,
      stopDisabled: stopDisabled,
      retry: retry, availability: actions?.availability, doctor: doctor, acknowledgement: acknowledgement)
  }

  var body: some View {
    TranscriptCollection(items: items, bot: bot, live: live, working: working, controls: controls,
                         scheme: scheme, accent: accent, typeSize: typeSize, calendar: calendar, reduced: reduceMotion, facesPaused: facesPaused,
                         arrivalEpoch: arrivalEpoch, scenePhase: scenePhase, jumpRequest: jumpRequest, sendCount: composer?.sendCount ?? 0,
                         imageAccess: imageAccess, outputOpener: outputOpener, openURL: openURL,
                         replyAction: reply.map { reply in { item in
                           guard case .row(.message(let message)) = item else { return }
                           reply(message)
                         } },
                         unreadDivider: conversation.attention?.divider, visibilityChanged: visibilityChanged, scrollVisibility: scrollVisibility,
                         hasLater: conversation.window?.hasLater == true, landedOnUnread: conversation.landedOnUnread, reachedLatest: { conversation.clearUnreadLanding() },
                         conversationRevealRevision: conversation.revealRevision, conversationRevealedMessage: conversation.revealedMessage,
                         initialAnchor: conversation.readingAnchor, initialOffset: conversation.readingAnchorOffset,
                         content: cellContent, changed: updatePlace, anchorChanged: { id, offset in
                           conversation.readingAnchor = id
                           conversation.readingAnchorOffset = offset
                         })
      .accessibilityIdentifier("conversation.transcript")
      .overlay(alignment: .bottomTrailing) {
        TranscriptControls(actions: actions, showingStatus: showingStatus, showJump: place.farFromBottom || conversation.window?.hasLater == true,
                           newBelow: newBelow, jump: jump)
      }
      .overlay {
        switch conversation.phase {
        case .failed:
          VStack(spacing: 10) {
            Text(Copy.conversationFailed).font(Typography.body).foregroundStyle(Palette.muted)
            Button(Copy.tryAgain) { Task { await conversation.open() } }
              .buttonStyle(.plain).foregroundStyle(Palette.primary)
          }
        case .loading: TranscriptSkeleton()
        case .loaded where conversation.window?.total == 0 && composer?.outgoing.isEmpty != false && !rows.contains(where: { if case .card = $0 { true } else { false } }): EmptyConversation(bot: bot)
        case .idle, .loaded: EmptyView()
        }
      }
      .onChange(of: composer?.sendCount) { old, count in
        if let count, count > (old ?? 0) { jump() }
      }
      .onChange(of: conversation.window) { old, new in
        if let new { composer?.settle(with: new) }
        if !place.nearBottom, (new?.total ?? 0) > (old?.total ?? 0) || (new?.liveText != nil && new?.liveText != old?.liveText) {
          newBelow = true
        }
      }
      .onAppear {
        #if DEBUG
        probe?.jump = jump
        probe?.jumpVisible = { place.farFromBottom }
        #endif
      }
      .task {
        await conversation.open()
        await conversation.attention?.open(window: conversation.window)
      }
      .onDisappear {
        #if DEBUG
        probe?.jump = nil
        probe?.jumpVisible = nil
        #endif
        conversation.close()
      }
  }

  private func jump() {
    conversation.clearUnreadLanding()
    newBelow = false
    if conversation.window?.hasLater == true {
      Task { await conversation.loadLatest(); jumpRequest += 1 }
    } else { jumpRequest += 1 }
  }

  private func updatePlace(_ next: ScrollPlace) {
    place = next
    if next.nearBottom { newBelow = false }
    if next.nearTop, conversation.window?.hasEarlier == true, !conversation.loadingEarlier {
      Task { await conversation.loadEarlier() }
    }
  }

  private func cellContent(_ item: TranscriptCollectionItem) -> AnyView {
    switch item {
    case .earlier(let loading):
      AnyView(LoadEarlierRow(loading: loading) { Task { await conversation.loadEarlier() } })
    case .row(let row): rowContent(row)
    case .group: AnyView(EmptyView())
    case .live(let text): AnyView(BotBubble(text: text))
    case .stopNotice(let notice): AnyView(StopNoticeRow(bot: bot, text: notice.text))
    case .outgoing(let message): outgoingContent(message)
    case .status: statusContent()
    }
  }
}

enum TranscriptCollectionItem: Equatable {
  case earlier(Bool), row(TranscriptRow), group(GroupConversationItem), live(String), outgoing(OutgoingMessage), stopNotice(StopNotice), status
  var canReply: Bool {
    switch self {
    case .row(.message(let message)): message.reference != nil && message.output == nil
    case .group(let message): message.kind != .system && !message.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    default: false
    }
  }

  var id: String {
    switch self {
    case .earlier: "earlier"
    case .row(let row): "row:\(row.id)"
    case .group(let item): "row:\(item.id)"
    case .live: "live"
    case .outgoing(let message): "outgoing:\(message.id)"
    case .stopNotice: "stop-notice"
    case .status: "status"
    }
  }
}

struct TranscriptCollectionControls: Equatable {
  var hasComposer: Bool
  var stopping: Bool
  var awaitingReply: Bool
  var hasDraft: Bool
  var stopDisabled: Bool
  var retry: [String: TranscriptRetryControl]
  var availability: MessageActionAvailability? = nil
  var doctor: DoctorLineState? = nil
  var acknowledgement: String? = nil
}

struct TranscriptRetryControl: Equatable { var retryable: Bool; var enabled: Bool; var busy = false; var moment = FailureMoment.current }

private final class TranscriptCollectionView: UICollectionView {
  var didLayout: (() -> Void)?
  override func layoutSubviews() {
    super.layoutSubviews()
    didLayout?()
  }
}

struct TranscriptCollection: UIViewRepresentable {
  let items: [TranscriptCollectionItem]
  let bot: RosterBot
  let live: Bool
  let working: Bool
  let controls: TranscriptCollectionControls
  let scheme: ColorScheme
  var accent: AccentPreference = .bot
  let typeSize: DynamicTypeSize
  let calendar: Calendar
  let reduced: Bool
  let facesPaused: Bool
  let arrivalEpoch: Int
  let scenePhase: ScenePhase
  let jumpRequest: Int
  var sendCount = 0
  var imageAccess: MessageImageAccess? = nil
  var outputOpener: OutputOpener? = nil
  var openURL: OpenURLAction? = nil
  var replyAction: ((TranscriptCollectionItem) -> Void)? = nil
  var unreadDivider: MessageReference? = nil
  var visibilityChanged: () -> Void = {}
  var scrollVisibility: (ScrollVisibilityEvent) -> Void = { _ in }
  var hasLater: Bool = false
  var landedOnUnread: Bool = false
  var reachedLatest: () -> Void = {}
  var conversationRevealRevision: Int = 0
  var conversationRevealedMessage: String? = nil
  let initialAnchor: String?
  let initialOffset: Double
  let content: (TranscriptCollectionItem) -> AnyView
  let changed: (ScrollPlace) -> Void
  let anchorChanged: (String?, Double) -> Void

  func arrivals(after old: TranscriptCollection?, existing: Set<String>) -> Set<String> {
    guard let old, old.bot.id == bot.id, old.scenePhase == .active, scenePhase == .active,
          !hasLater, !old.hasLater, conversationRevealRevision == old.conversationRevealRevision,
          old.arrivalEpoch == arrivalEpoch else { return [] }
    let sending = sendCount > old.sendCount
    let newReply = live && old.live && !existing.contains("live")
    guard let tail = old.items.last(where: { item in
      switch item { case .row(.message), .group: true; default: false }
    }), let start = items.lastIndex(where: { $0.id == tail.id }) else {
      return sending ? Set(items.compactMap { item in
        if case .outgoing = item, !existing.contains(item.id) { return item.id }
        return nil
      }) : []
    }
    return Set(items.dropFirst(start + 1).compactMap { item in
      guard !existing.contains(item.id) else { return nil }
      switch item {
      case .outgoing: return sending ? item.id : nil
      case .row(.message(let message)): return message.speaker == .bot && newReply ? item.id : nil
      case .live: return newReply ? item.id : nil
      case .group: return live && old.live ? item.id : nil
      default: return nil
      }
    })
  }

  func makeCoordinator() -> Coordinator { Coordinator(self) }

  func makeUIView(context: Context) -> UICollectionView {
    var configuration = UICollectionLayoutListConfiguration(appearance: .plain)
    configuration.showsSeparators = false
    configuration.backgroundColor = .clear
    configuration.leadingSwipeActionsConfigurationProvider = { [weak coordinator = context.coordinator] path in
      coordinator?.replyActions(at: path)
    }
    let collection = TranscriptCollectionView(frame: .zero, collectionViewLayout: UICollectionViewCompositionalLayout.list(using: configuration))
    collection.backgroundColor = .clear
    collection.keyboardDismissMode = .interactive
    collection.alwaysBounceVertical = true
    collection.allowsSelection = false
    collection.selfSizingInvalidation = .enabledIncludingConstraints
    collection.contentInset = UIEdgeInsets(top: 7, left: 0, bottom: 7, right: 0)
    context.coordinator.attach(collection)
    collection.didLayout = { [weak coordinator = context.coordinator] in coordinator?.layoutFinished() }
    return collection
  }

  func updateUIView(_ collection: UICollectionView, context: Context) { context.coordinator.update(self) }
  static func dismantleUIView(_ collection: UICollectionView, coordinator: Coordinator) { coordinator.invalidate() }

  @MainActor final class Coordinator: NSObject, UICollectionViewDelegate {
    private var owner: TranscriptCollection
    private weak var collection: UICollectionView?
    private var source: UICollectionViewDiffableDataSource<Int, String>!
    private var cells: [String: TranscriptCollectionItem] = [:]
    private var applied: TranscriptCollection?
    private var applying = false
    private var needsUpdate = false
    private var initialized = false
    private var followingBottom: Bool
    private var suppressAnchorPersistence: Bool
    private var scrollingProgrammatically = false
    private var lastPlace: ScrollPlace?
    private var publishedPlace: ScrollPlace?
    private var publishedAnchorID: String?
    private var lastJump = 0
    private var lastReveal = 0
    private var lastAnchorID: String?
    private var reportSerial = 0
    private var active = true
    private var correcting = false
    private var heldAnchor: (String, Double)?
    private var lastLayoutTarget: CGFloat?
    private weak var editedField: UIView?
    #if DEBUG
    private let diagnostics = TranscriptScrollDiagnostics.enabled ? TranscriptScrollDiagnostics() : nil
    private let stability = TranscriptScrollStabilityProbe.enabled ? TranscriptScrollStabilityProbe() : nil
    private var measuredAutomaticScroll = false
    #endif

    init(_ owner: TranscriptCollection) {
      self.owner = owner
      followingBottom = owner.initialAnchor == nil
      suppressAnchorPersistence = owner.landedOnUnread
    }

    func invalidate() {
      #if DEBUG
      diagnostics?.end()
      stability?.end()
      #endif
      persistAnchor()
      active = false
      NotificationCenter.default.removeObserver(self)
      collection?.delegate = nil
      collection?.dataSource = nil
      source = nil
      cells.removeAll()
    }

    func attach(_ collection: UICollectionView) {
      self.collection = collection
      collection.delegate = self
      for name in [UITextField.textDidBeginEditingNotification, UITextView.textDidBeginEditingNotification] {
        NotificationCenter.default.addObserver(self, selector: #selector(editingBegan), name: name, object: nil)
      }
      for name in [UITextField.textDidEndEditingNotification, UITextView.textDidEndEditingNotification] {
        NotificationCenter.default.addObserver(self, selector: #selector(editingEnded), name: name, object: nil)
      }
      let registration = UICollectionView.CellRegistration<UICollectionViewListCell, String> { [weak self] cell, _, id in
        guard let self, self.active, let item = self.cells[id] else { return }
        #if DEBUG
        self.diagnostics?.configured()
        self.stability?.configured()
        #endif
        let owner = self.owner
        cell.contentConfiguration = UIHostingConfiguration {
          owner.content(item)
            #if DEBUG
            .stabilityControlRow()
            #endif
            .frame(maxWidth: ConversationAppearance.width).frame(maxWidth: .infinity)
            .environment(\.colorScheme, owner.scheme)
            .environment(\.dynamicTypeSize, owner.typeSize)
            .modifier(MotionPreferences())
            .environment(\.facesPaused, owner.facesPaused)
            .environment(\.faceArrivalEpoch, owner.arrivalEpoch)
            .environment(\.scenePhase, owner.scenePhase)
            .environment(\.messageImageAccess, owner.imageAccess)
            .environment(\.outputOpener, owner.outputOpener)
            .transformEnvironment(\.openURL) { if let held = owner.openURL { $0 = held } }
            .tint(Palette.primary)
        }.margins(.horizontal, ConversationAppearance.gutter).margins(.vertical, 5).minSize(width: 0, height: 0)
        cell.backgroundConfiguration = .clear()
      }
      source = UICollectionViewDiffableDataSource<Int, String>(collectionView: collection) { collection, path, id in
        collection.dequeueConfiguredReusableCell(using: registration, for: path, item: id)
      }
    }

    @objc private func editingBegan(_ notification: Notification) {
      guard active, let collection, let field = notification.object as? UIView, field.isDescendant(of: collection) else { return }
      editedField = field
      collection.setNeedsLayout()
    }

    @objc private func editingEnded(_ notification: Notification) {
      guard let field = notification.object as? UIView, field === editedField else { return }
      editedField = nil
      collection?.setNeedsLayout()
    }

    func replyActions(at path: IndexPath) -> UISwipeActionsConfiguration? {
      guard owner.replyAction != nil, let id = source.itemIdentifier(for: path),
            let item = cells[id], item.canReply else { return nil }
      let action = UIContextualAction(style: .normal, title: "Reply") { [weak self] _, _, completion in
        guard let self, self.active, let item = self.cells[id], item.canReply,
              let reply = self.owner.replyAction else { completion(false); return }
        reply(item)
        completion(true)
      }
      action.image = UIImage(systemName: "arrowshape.turn.up.left.fill")
      action.backgroundColor = UIColor(Palette.muted).resolvedColor(with: collection?.traitCollection ?? .current)
      let configuration = UISwipeActionsConfiguration(actions: [action])
      configuration.performsFirstActionWithFullSwipe = true
      return configuration
    }

    func update(_ next: TranscriptCollection) {
      guard active else { return }
      owner = next
      if next.landedOnUnread { suppressAnchorPersistence = true }
      guard let collection else { return }
      guard !applying else { needsUpdate = true; return }
      if let old = applied, sameContent(old, next) {
        handleJump()
        return
      }
      if let old = applied, lastJump == next.jumpRequest,
         collection.isTracking || collection.isDragging || collection.isDecelerating,
         let firstRow = old.items.first(where: { item in
           switch item { case .row(.message), .group: true; default: false }
         }),
         let oldIndex = old.items.firstIndex(where: { $0.id == firstRow.id }),
         let newIndex = next.items.firstIndex(where: { $0.id == firstRow.id }), newIndex > oldIndex {
        #if DEBUG
        stability?.record("defer-prepend", ["old": String(oldIndex), "new": String(newIndex)])
        #endif
        needsUpdate = true
        return
      }
      applying = true
      #if DEBUG
      diagnostics?.updated()
      stability?.updated()
      #endif
      let anchor = initialized && !followingBottom ? (heldAnchor ?? captureAnchor()) : nil
      let keepBottom = followingBottom
      let first = !initialized
      let oldIDs = Set(source.snapshot().itemIdentifiers)
      let toReconfigure = Self.changedItemIDs(from: applied, to: next, existing: oldIDs)
      let arrivals = keepBottom && !scrollingProgrammatically && !collection.isTracking &&
        !collection.isDragging && !collection.isDecelerating ? next.arrivals(after: applied, existing: oldIDs) : []
      let previousOffset = collection.contentOffset.y
      let tailGrowthOnly =
        initialized && keepBottom && !first && applied != nil && Self.isTailOrLiveUpdate(from: applied!, to: next)
      for item in next.items { cells[item.id] = item }
      var snapshot = NSDiffableDataSourceSnapshot<Int, String>()
      snapshot.appendSections([0])
      snapshot.appendItems(next.items.map(\.id))
      if !toReconfigure.isEmpty { snapshot.reconfigureItems(toReconfigure) }
      applied = next
      source.apply(snapshot, animatingDifferences: false) { [weak self, weak collection] in
        guard let self, self.active, let collection else { return }
        collection.layoutIfNeeded()
        self.scrollingProgrammatically = true
        if collection.isTracking || collection.isDragging || collection.isDecelerating {
          self.heldAnchor = self.captureAnchor()
        } else if first, let id = next.initialAnchor {
          self.heldAnchor = ("row:\(id)", next.initialOffset)
          self.restoreAnchor(id: "row:\(id)", offset: next.initialOffset)
        } else if keepBottom {
          self.heldAnchor = nil
          if tailGrowthOnly {
            self.pinToBottomOffset(in: collection)
          } else {
            self.scrollToBottom(animated: false)
          }
        } else if let anchor {
          self.heldAnchor = anchor
          self.restoreAnchor(id: anchor.0, offset: anchor.1)
        }
        self.scrollingProgrammatically = false
        if !arrivals.isEmpty, !collection.isTracking, !collection.isDragging, !collection.isDecelerating {
          self.animateArrival(arrivals, from: previousOffset, in: collection)
        }
        self.initialized = next.items.contains { $0 != .status }
        self.applying = false
        let held = Set(self.source.snapshot().itemIdentifiers)
        self.cells = self.cells.filter { held.contains($0.key) }
        self.handleJump()
        #if DEBUG
        if !self.measuredAutomaticScroll, ConversationScrollFixture.measuring, self.initialized {
          self.measuredAutomaticScroll = true
          self.scrollingProgrammatically = true
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self, weak collection] in
            guard let self, self.active, let collection else { return }
            self.diagnostics?.waitForStart(collection) { [weak self] in self?.scrollingProgrammatically = false }
          }
        }
        #endif
        self.layoutFinished()
        self.reportPlace()
        if self.needsUpdate { self.needsUpdate = false; self.update(self.owner) }
      }
    }

    private static func isTailOrLiveUpdate(from old: TranscriptCollection, to next: TranscriptCollection) -> Bool {
      let oldMessages = old.items.compactMap { item -> String? in
        if case .row = item { return item.id }
        if case .group = item { return item.id }
        return nil
      }
      let nextMessages = next.items.compactMap { item -> String? in
        if case .row = item { return item.id }
        if case .group = item { return item.id }
        return nil
      }
      guard nextMessages.count >= oldMessages.count else { return false }
      return Array(nextMessages.prefix(oldMessages.count)) == oldMessages
    }

    private static func changedItemIDs(
      from old: TranscriptCollection?,
      to next: TranscriptCollection,
      existing: Set<String>
    ) -> [String] {
      guard let old else {
        return next.items.map(\.id).filter { existing.contains($0) }
      }
      let globalChanged =
        old.scheme != next.scheme
        || old.accent != next.accent
        || old.typeSize != next.typeSize
        || old.calendar != next.calendar
        || old.reduced != next.reduced
        || old.imageAccess != next.imageAccess
        || old.outputOpener != next.outputOpener
        || old.scenePhase != next.scenePhase
        || old.unreadDivider != next.unreadDivider
        || old.bot.id != next.bot.id
        || old.bot.name != next.bot.name
        || old.bot.face != next.bot.face
      if globalChanged {
        return next.items.map(\.id).filter { existing.contains($0) }
      }
      let oldById = Dictionary(uniqueKeysWithValues: old.items.map { ($0.id, $0) })
      let statusChanged =
        old.working != next.working
        || old.live != next.live
        || old.facesPaused != next.facesPaused
        || old.arrivalEpoch != next.arrivalEpoch
        || old.bot.activity != next.bot.activity
        || old.controls.hasComposer != next.controls.hasComposer
        || old.controls.stopping != next.controls.stopping
        || old.controls.awaitingReply != next.controls.awaitingReply
        || old.controls.hasDraft != next.controls.hasDraft
        || old.controls.stopDisabled != next.controls.stopDisabled
        || old.controls.acknowledgement != next.controls.acknowledgement
      let availabilityChanged = old.controls.availability != next.controls.availability
      let retryChanged = old.controls.retry != next.controls.retry
      let doctorChanged = old.controls.doctor != next.controls.doctor
      var changed: [String] = []
      changed.reserveCapacity(4)
      for item in next.items {
        guard existing.contains(item.id) else { continue }
        if oldById[item.id] != item {
          changed.append(item.id)
          continue
        }
        switch item {
        case .status:
          if statusChanged { changed.append(item.id) }
        case .row(.message(let message)):
          if availabilityChanged {
            changed.append(item.id)
          } else if retryChanged,
                    old.controls.retry[message.id] != next.controls.retry[message.id] {
            changed.append(item.id)
          } else if doctorChanged,
                    old.controls.doctor?.messageId == message.id || next.controls.doctor?.messageId == message.id {
            changed.append(item.id)
          }
        default:
          break
        }
      }
      return changed
    }

    private static let arrivalKey = "messageArrival"

    private func animateArrival(_ arrivals: Set<String>, from previousOffset: CGFloat, in collection: UICollectionView) {
      let shift = max(0, collection.contentOffset.y - previousOffset)
      for path in collection.indexPathsForVisibleItems {
        guard let id = source.itemIdentifier(for: path), id != "status", let cell = collection.cellForItem(at: path) else { continue }
        let entering = arrivals.contains(id)
        var effects: [CAAnimation] = []
        let duration = owner.reduced ? 0.08 : 0.16
        if !owner.reduced && (entering || shift > 0.5) {
          let slide = CABasicAnimation(keyPath: "transform.translation.y")
          slide.isAdditive = true
          slide.fromValue = min(max(entering ? 8 : 0, shift), collection.bounds.height)
          slide.toValue = 0
          slide.duration = duration
          effects.append(slide)
        }
        if entering {
          let fade = CABasicAnimation(keyPath: "opacity")
          fade.fromValue = 0
          fade.toValue = 1
          fade.duration = duration
          effects.append(fade)
        }
        if effects.isEmpty { continue }
        let group = CAAnimationGroup()
        group.animations = effects
        group.duration = duration
        group.timingFunction = CAMediaTimingFunction(name: .easeOut)
        cell.layer.add(group, forKey: Self.arrivalKey)
      }
    }

    func collectionView(_ collectionView: UICollectionView, didEndDisplaying cell: UICollectionViewCell, forItemAt indexPath: IndexPath) {
      cell.layer.removeAnimation(forKey: Self.arrivalKey)
    }

    private func pinToBottomOffset(in collection: UICollectionView) {
      let bottom = max(
        -collection.adjustedContentInset.top,
        collection.contentSize.height + collection.adjustedContentInset.bottom - collection.bounds.height
      )
      lastLayoutTarget = bottom
      if abs(collection.contentOffset.y - bottom) > 0.5 {
        UIView.performWithoutAnimation {
          collection.setContentOffset(CGPoint(x: 0, y: bottom), animated: false)
        }
      }
    }

    private func sameContent(_ a: TranscriptCollection, _ b: TranscriptCollection) -> Bool {
      a.items == b.items && a.bot == b.bot && a.live == b.live && a.working == b.working
        && a.imageAccess == b.imageAccess && a.outputOpener == b.outputOpener
        && a.controls == b.controls && a.scheme == b.scheme && a.accent == b.accent && a.typeSize == b.typeSize
        && a.calendar == b.calendar
        && a.reduced == b.reduced && a.facesPaused == b.facesPaused
        && a.arrivalEpoch == b.arrivalEpoch && a.scenePhase == b.scenePhase && a.unreadDivider == b.unreadDivider
    }

    private func handleJump() {
      if lastReveal != owner.conversationRevealRevision,
         let id = owner.conversationRevealedMessage, let path = source.indexPath(for: "row:\(id)") {
        lastReveal = owner.conversationRevealRevision
        if owner.landedOnUnread { suppressAnchorPersistence = true }
        followingBottom = false
        heldAnchor = ("row:\(id)", 0)
        scrollingProgrammatically = true
        collection?.scrollToItem(at: path, at: .top, animated: false)
        collection?.layoutIfNeeded()
        restoreAnchor(id: "row:\(id)", offset: 0)
        scrollingProgrammatically = false
        reportPlace()
      }
      guard lastJump != owner.jumpRequest else { return }
      lastJump = owner.jumpRequest
      suppressAnchorPersistence = false
      owner.reachedLatest()
      followingBottom = true
      heldAnchor = nil
      scrollToBottom(animated: !owner.reduced)
    }

    private func scrollToBottom(animated: Bool) {
      guard collection != nil else { return }
      scrollingProgrammatically = true
      let move = { [weak self, weak collection] in
        guard let self, self.active, let collection,
              let id = self.source.snapshot().itemIdentifiers.last,
              let path = self.source.indexPath(for: id) else { return }
        collection.scrollToItem(at: path, at: .bottom, animated: false)
        collection.layoutIfNeeded()
        let bottom = max(-collection.adjustedContentInset.top,
                         collection.contentSize.height + collection.adjustedContentInset.bottom - collection.bounds.height)
        collection.setContentOffset(CGPoint(x: 0, y: bottom), animated: false)
      }
      if animated {
        UIView.animate(withDuration: 0.24, delay: 0, options: [.curveEaseOut, .beginFromCurrentState, .allowUserInteraction], animations: move) { [weak self] _ in
          guard let self, self.active else { return }
          if self.followingBottom { move() }
          self.scrollingProgrammatically = false
          self.reportPlace()
        }
      } else {
        move()
        scrollingProgrammatically = false
      }
    }

    private func captureAnchor() -> (String, Double)? {
      guard let collection else { return nil }
      let top = collection.contentOffset.y + collection.adjustedContentInset.top
      let visible = collection.indexPathsForVisibleItems.compactMap { path -> (String, CGRect)? in
        guard let id = source.itemIdentifier(for: path), id.hasPrefix("row:"),
              let attributes = collection.layoutAttributesForItem(at: path) else { return nil }
        return (id, attributes.frame)
      }.filter { $0.1.maxY > top }.sorted { $0.1.minY < $1.1.minY }
      guard let first = visible.first else { return nil }
      return (first.0, Double(top - first.1.minY))
    }

    private func restoreAnchor(id: String, offset: Double) {
      guard let collection, let path = source.indexPath(for: id) else { return }
      collection.scrollToItem(at: path, at: .top, animated: false)
      collection.layoutIfNeeded()
      guard let attributes = collection.layoutAttributesForItem(at: path) else { return }
      collection.setContentOffset(CGPoint(x: 0, y: anchorY(frame: attributes.frame, offset: offset, in: collection)), animated: false)
    }

    private func anchorY(frame: CGRect, offset: Double, in collection: UICollectionView) -> CGFloat {
      let withinRow = min(CGFloat(offset), max(0, frame.height - 1))
      let minimum = -collection.adjustedContentInset.top
      let maximum = max(minimum, collection.contentSize.height + collection.adjustedContentInset.bottom - collection.bounds.height)
      return min(maximum, max(minimum, frame.minY + withinRow - collection.adjustedContentInset.top))
    }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
      owner.scrollVisibility(.began)
      scrollingProgrammatically = false
      #if DEBUG
      diagnostics?.begin(scrollView)
      if let collection { stability?.begin(collection) }
      #endif
    }

    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
      if !decelerate {
        owner.scrollVisibility(.ended)
        persistAnchor()
        applyDeferredUpdate()
        #if DEBUG
        diagnostics?.end()
        stability?.finishAfterSettling()
        #endif
      }
    }
    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) {
      owner.scrollVisibility(.ended)
      persistAnchor()
      applyDeferredUpdate()
      #if DEBUG
      diagnostics?.end()
      stability?.finishAfterSettling()
      #endif
    }

    private func applyDeferredUpdate() {
      guard needsUpdate, !applying else { return }
      needsUpdate = false
      update(owner)
    }

    private func persistAnchor() {
      if let collection { lastLayoutTarget = layoutTarget(in: collection) }
      if followingBottom || suppressAnchorPersistence {
        if followingBottom { heldAnchor = nil }
        owner.anchorChanged(nil, 0)
        return
      }
      guard let anchor = captureAnchor() else { return }
      heldAnchor = anchor
      owner.anchorChanged(String(anchor.0.dropFirst(4)), anchor.1)
    }

    func layoutFinished() {
      guard let collection, active, initialized, !applying, !correcting, !scrollingProgrammatically,
            !collection.isTracking, !collection.isDragging, !collection.isDecelerating else { return }
      guard let target = layoutTarget(in: collection) else { return }
      guard lastLayoutTarget != target else { reportPlace(); return }
      lastLayoutTarget = target
      if abs(collection.contentOffset.y - target) > 0.5 {
        #if DEBUG
        diagnostics?.corrected()
        stability?.corrected(from: collection.contentOffset.y, to: target)
        #endif
        correcting = true
        collection.setContentOffset(CGPoint(x: 0, y: target), animated: false)
        correcting = false
      }
      reportPlace()
    }

    private func layoutTarget(in collection: UICollectionView) -> CGFloat? {
      restingTarget(in: collection).map { showingEditedField(from: $0, in: collection) }
    }

    private func showingEditedField(from target: CGFloat, in collection: UICollectionView) -> CGFloat {
      guard let field = editedField, field.isFirstResponder, field.isDescendant(of: collection) else { return target }
      let frame = field.convert(field.bounds, to: collection).insetBy(dx: 0, dy: -36)
      let inset = collection.adjustedContentInset
      if frame.minY < target + inset.top { return max(-inset.top, frame.minY - inset.top) }
      let hidden = frame.maxY - (target + collection.bounds.height - inset.bottom)
      return hidden > 0 ? target + hidden : target
    }

    private func restingTarget(in collection: UICollectionView) -> CGFloat? {
      if followingBottom {
        return max(-collection.adjustedContentInset.top,
                   collection.contentSize.height + collection.adjustedContentInset.bottom - collection.bounds.height)
      } else if let heldAnchor, let path = source.indexPath(for: heldAnchor.0),
                let attributes = collection.layoutAttributesForItem(at: path) {
        return anchorY(frame: attributes.frame, offset: heldAnchor.1, in: collection)
      }
      return nil
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
      guard active, initialized, !correcting else { return }
      let below = scrollView.contentSize.height + scrollView.adjustedContentInset.bottom - scrollView.contentOffset.y - scrollView.bounds.height
      let gesture = scrollView.isDragging || scrollView.isDecelerating
      let accessibilityScroll = !applying && !scrollingProgrammatically
        && (UIAccessibility.isVoiceOverRunning || UIAccessibility.isSwitchControlRunning)
      if gesture || accessibilityScroll {
        followingBottom = below < 80
        if followingBottom && !owner.hasLater {
          suppressAnchorPersistence = false
          owner.reachedLatest()
        }
        heldAnchor = followingBottom ? nil : captureAnchor()
        if let collection { lastLayoutTarget = layoutTarget(in: collection) }
      }
      guard !applying, !scrollingProgrammatically else { return }
      if gesture || accessibilityScroll {
        owner.scrollVisibility(.moved)
        reportPlace(scheduleVisibility: false)
      } else {
        reportPlace()
      }
    }

    private func reportPlace(scheduleVisibility: Bool = true) {
      if scheduleVisibility { owner.visibilityChanged() }
      guard let collection, initialized else { return }
      let below = collection.contentSize.height + collection.adjustedContentInset.bottom - collection.contentOffset.y - collection.bounds.height
      let place = ScrollPlace(nearTop: collection.contentOffset.y + collection.adjustedContentInset.top < collection.bounds.height,
                              nearBottom: below < 80, farFromBottom: below > collection.bounds.height)
      let anchor = (followingBottom || suppressAnchorPersistence) ? nil : captureAnchor()
      let placeChanged = place != lastPlace
      let anchorChanged = anchor?.0 != lastAnchorID
      guard placeChanged || anchorChanged else { return }
      lastPlace = place
      lastAnchorID = anchor?.0
      reportSerial += 1
      let serial = reportSerial
      DispatchQueue.main.async { [weak self] in
        guard let self, self.active, self.reportSerial == serial else { return }
        if self.publishedPlace != place {
          self.publishedPlace = place
          self.owner.changed(place)
        }
        if self.publishedAnchorID != anchor?.0 {
          self.publishedAnchorID = anchor?.0
          self.owner.anchorChanged(anchor.map { String($0.0.dropFirst(4)) }, anchor?.1 ?? 0)
        }
      }
    }
  }
}
#endif
