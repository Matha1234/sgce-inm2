from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count, Prefetch
from django.db.models.deletion import ProtectedError
from rest_framework import generics, status
from rest_framework.exceptions import PermissionDenied, ValidationError as DRFValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.utilisateurs.permissions import IsAdmin, IsAgentSDO, IsChefAtelier, IsMagasinier

from .models import (
    Article,
    Atelier,
    Commande,
    Devis,
    DossierFabrication,
    EtapeProduction,
    ExecutionOperation,
    LigneDevis,
    LigneMatiereDevis,
    LigneOperationDevis,
    MouvementStock,
    OptionDevis,
    OrganismeClient,
)
from .serializers import (
    ArticleSerializer,
    AtelierSerializer,
    CommandeSerializer,
    DevisSerializer,
    DossierFabricationSerializer,
    EtapeProductionSerializer,
    ExecutionOperationSerializer,
    LigneMatiereDevisSerializer,
    LigneOperationDevisSerializer,
    MouvementStockSerializer,
    OptionDevisSerializer,
    OrganismeClientSerializer,
)


# ------------------------------------------------------------------
# Optimisation des requêtes (évite les N+1 sur les listes)
# ------------------------------------------------------------------

def _prefetch_devis(prefixe=""):
    """
    Relations du devis à précharger.

    Sans cela, DevisSerializer déclenchait environ 6 requêtes par devis
    (estimation IA, options, lignes de devis, matières, opérations), soit
    436 requêtes pour 72 commandes sur /api/commandes/.
    """
    return [
        f"{prefixe}options",
        f"{prefixe}estimation_ia",
        Prefetch(
            f"{prefixe}lignes_devis",
            queryset=LigneDevis.objects.select_related("composant").prefetch_related(
                "lignes_matiere__article",
                "lignes_operation__poste",
            ),
        ),
    ]


def _queryset_commandes():
    """Commandes avec leur organisme, leur devis complet et leur dossier."""
    return (
        Commande.objects.select_related("organisme", "devis", "dossier_fabrication")
        .prefetch_related(*_prefetch_devis("devis__"))
        .all()
    )


def _queryset_devis():
    """Devis avec toutes les relations lues par DevisSerializer."""
    return (
        Devis.objects.select_related(
            "commande",
            "commande__organisme",
            "produit_catalogue",
            "valide_par",
        )
        .prefetch_related(*_prefetch_devis())
        .all()
    )


# ------------------------------------------------------------------
# Organismes / Commandes / Devis
# ------------------------------------------------------------------

class OrganismeClientListCreateView(generics.ListCreateAPIView):
    """Liste et creation des organismes clients - reserve a l'Agent SDO / Admin."""

    queryset = (
        OrganismeClient.objects.annotate(nombre_commandes=Count("commandes"))
        .order_by("nom")
    )
    serializer_class = OrganismeClientSerializer
    permission_classes = [IsAgentSDO]


class OrganismeClientDetailView(generics.RetrieveUpdateDestroyAPIView):
    """
    Consultation / modification / suppression d'un organisme client.

    - GET, PUT, PATCH : Agent SDO / Admin ;
    - DELETE : Admin uniquement, et refuse si des commandes sont rattachees
      (la cle etrangere est en PROTECT : on ne perd pas l'historique).
    """

    queryset = (
        OrganismeClient.objects.annotate(nombre_commandes=Count("commandes"))
        .order_by("nom")
    )
    serializer_class = OrganismeClientSerializer

    def get_permissions(self):
        if self.request.method == "DELETE":
            return [IsAdmin()]
        return [IsAgentSDO()]

    def destroy(self, request, *args, **kwargs):
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            return Response(
                {
                    "detail": (
                        "Suppression impossible : des commandes sont rattachées "
                        "à cet organisme client."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )


class CommandeListCreateView(generics.ListCreateAPIView):
    """
    Liste des commandes : accessible a tout utilisateur authentifie.
    Creation : reservee a l'Agent SDO (et l'Administrateur).

    GET ?organisme=<id> - historique des commandes (et de leur devis, imbrique
    dans CommandeSerializer) d'un organisme client donne (UC-14 : « consulter
    l'historique des commandes et devis d'un client »), auparavant absent.
    """

    queryset = _queryset_commandes()
    serializer_class = CommandeSerializer

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAgentSDO()]
        return [IsAuthenticated()]

    def get_queryset(self):
        queryset = super().get_queryset()
        organisme_id = self.request.query_params.get("organisme")
        if organisme_id:
            queryset = queryset.filter(organisme_id=organisme_id)
        return queryset

    def perform_create(self, serializer):
        serializer.save(cree_par=self.request.user)


class CommandeDetailView(generics.RetrieveUpdateAPIView):
    """Consultation d'une commande ; modification reservee a l'Agent SDO/Admin."""

    queryset = _queryset_commandes()
    serializer_class = CommandeSerializer

    def get_permissions(self):
        if self.request.method in {"PUT", "PATCH"}:
            return [IsAgentSDO()]
        return [IsAuthenticated()]


class CommandeAnnulerView(generics.GenericAPIView):
    """
    POST /api/commandes/<pk>/annuler/ — annulation d'une commande, reservee a
    l'Agent SDO (et a l'Admin).

    P2 : le statut ANNULEE etait declare, traduit et colore dans l'interface
    mais aucune ecriture ne pouvait l'atteindre (`statut` en lecture seule dans
    le serializer, aucune vue dediee) : une commande annulee cote client
    restait vivante dans le systeme et conservait ses reserves de stock. Les
    regles de transition sont dans `services.annuler_commande`.
    """

    queryset = _queryset_commandes()
    serializer_class = CommandeSerializer
    permission_classes = [IsAgentSDO]

    def post(self, request, *args, **kwargs):
        from .services import annuler_commande

        commande = self.get_object()
        try:
            annuler_commande(commande, par=request.user)
        except DjangoValidationError as exc:
            raise DRFValidationError(
                {"statut": getattr(exc, "messages", [str(exc)])}
            )
        return Response(self.get_serializer(commande).data, status=status.HTTP_200_OK)


class DevisListCreateView(generics.ListCreateAPIView):
    """
    GET  /api/devis/  — liste de tous les devis (Agent SDO / Admin).
    POST /api/devis/  — creation d'un devis (RG16).

    Calcule automatiquement une estimation intelligente des couts (RG4)
    pour les devis hors catalogue.

    Si le devis est marque comme pluriannuel (`pluriannuel=true`), et que
    le taux d'inflation projete n'a pas ete fourni explicitement, il est
    calcule automatiquement a partir de l'historique interne de l'INM, et
    le prix de vente est ajuste vers un prix unitaire equilibre sur toute
    la duree du contrat (RG22).

    Filtres optionnels :
      ?commande=<id>   — devis d'une commande donnee
      ?valide=true|false — filtrer selon la validation
    """

    queryset = _queryset_devis().order_by("-date_devis")
    serializer_class = DevisSerializer
    permission_classes = [IsAgentSDO]

    def get_queryset(self):
        queryset = super().get_queryset()
        commande_id = self.request.query_params.get("commande")
        if commande_id:
            queryset = queryset.filter(commande_id=commande_id)
        valide = self.request.query_params.get("valide")
        if valide is not None and valide != "":
            queryset = queryset.filter(
                valide=str(valide).lower() in ("1", "true", "oui", "yes")
            )
        return queryset

    @transaction.atomic
    def perform_create(self, serializer):
        # Correction P1 (memes motifs que DevisDetailView.perform_update) :
        # devis, lignes de devis, detail matiere/operation, estimation IA et
        # projection pluriannuelle sont ecrits dans une seule transaction. Sans
        # cela, un echec en cours de route laissait en base un devis orphelin
        # avec ses LigneDevis mais sans aucun detail (RG39).
        produit_catalogue = serializer.validated_data.get("produit_catalogue")
        prix_revient_kwargs = {}

        if produit_catalogue and "prix_revient" not in serializer.validated_data:
            # RG27 : le prix de revient d'un devis rattaché au catalogue est
            # calculé automatiquement, composant par composant, plutôt que
            # saisi manuellement.
            commande = serializer.validated_data["commande"]
            resultat = produit_catalogue.calculer_prix_revient(commande.quantite)
            prix_revient_kwargs["prix_revient"] = resultat["prix_revient"]

        devis = serializer.save(**prix_revient_kwargs)

        if produit_catalogue:
            # RG27 + RG28 : génère les LigneDevis (chiffrage prévisionnel par
            # composant) et applique les remarques techniques de l'Agent SDO,
            # qui prévalent sur le catalogue en cas de divergence (RG30).
            remarques = {
                r["composant"]: r.get("remarque", "")
                for r in serializer.validated_data.get("remarques_lignes", [])
            }
            devis.generer_lignes_devis(remarques)

        # Estimation IA legacy (type_document / quantite / atelier) : uniquement
        # pour les devis hors catalogue. Quand un produit_catalogue est présent,
        # le prix de revient déterministe (composant par composant) fait déjà
        # autorité — appeler predire_cout produirait une valeur divergente et
        # non liée à la nomenclature réelle (cf. clarification STI / UC-02).
        if not produit_catalogue:
            from apps.ia.ml.estimation_service import predire_cout
            from apps.ia.models import EstimationIA

            resultat = predire_cout(
                type_document=devis.commande.type_document,
                quantite=devis.commande.quantite,
                atelier=devis.commande.atelier,
            )
            EstimationIA.objects.update_or_create(
                devis=devis,
                defaults={
                    "prix_predit": resultat["prix_predit"],
                    "duree_predite": resultat["duree_predite"],
                    "version_modele": resultat["version_modele"],
                    "methode": resultat.get("methode", "HEURISTIQUE"),
                    "score_confiance": resultat.get("score_confiance"),
                },
            )

        if devis.pluriannuel and devis.duree_contrat_annees:
            from apps.ia.ml.inflation_service import projeter_devis_pluriannuel

            projection = projeter_devis_pluriannuel(
                prix_vente_actuel=devis.prix_vente,
                duree_annees=devis.duree_contrat_annees,
                taux_inflation_pct=devis.taux_inflation_projete,  # None -> calcule automatiquement
            )
            devis.taux_inflation_projete = projection["taux_inflation_projete"]
            devis.prix_vente = projection["prix_vente_equilibre"]
            devis.save(update_fields=["taux_inflation_projete", "prix_vente"])


class DevisDetailView(generics.RetrieveUpdateAPIView):
    """
    Consultation et validation d'un devis - reservee a l'Agent SDO (RG16).
    La validation fait passer la commande associee au statut VALIDEE (RG5)
    et declenche automatiquement la generation du dossier de fabrication
    (RG4, RG5, RG8, RG34 - UC-03, memoire section 5.10.4).

    Correctif (UC-13, tableau des acteurs : « modifie un devis tant qu'il
    n'est pas validé ») : un devis déjà validé ne peut plus être modifié -
    cette contrainte n'était pas encore appliquée côté vue.

    Correction P1 : `serializer.save()` (qui pose `valide=True`) était exécuté
    AVANT le bloc atomic. En cas d'échec de la génération du dossier (stock
    insuffisant RG11, aucun atelier de référence configuré), le dossier et le
    statut de la commande étaient annulés mais le devis restait validé - état
    incohérent que RG16 empêchait ensuite de réparer. Toute la validation tient
    désormais dans une seule transaction.
    """

    queryset = _queryset_devis()
    serializer_class = DevisSerializer
    permission_classes = [IsAgentSDO]

    def perform_update(self, serializer):
        try:
            with transaction.atomic():
                devis = serializer.save()
                if not devis.valide:
                    return

                if not devis.valide_par:
                    devis.valide_par = self.request.user
                    devis.save(update_fields=["valide_par"])

                # RG5 : la commande devient VALIDEE. On passe par save() et non
                # queryset.update() : ce dernier ne déclenche ni pre_save ni
                # post_save, et la notification automatique RG18 était perdue.
                commande = devis.commande
                if commande.statut != Commande.Statut.VALIDEE:
                    commande.statut = Commande.Statut.VALIDEE
                    commande.save(update_fields=["statut"])

                # RG4/RG5/RG8/RG34 (UC-03) : génération automatique du
                # dossier de fabrication à la validation, sans action
                # manuelle supplémentaire de l'Agent SDO. Regroupée dans
                # la même transaction que la mise à jour du statut de la
                # commande : un échec (ex. aucun atelier de référence
                # configuré) annule les deux plutôt que de laisser la
                # commande passer VALIDEE sans dossier associé.
                from .services import generer_dossier_fabrication

                generer_dossier_fabrication(devis)
        except DjangoValidationError as exc:
            raise DRFValidationError(
                {"dossier_fabrication": getattr(exc, "messages", [str(exc)])}
            )


# ------------------------------------------------------------------
# Ateliers / Dossiers de fabrication / Etapes de production
# ------------------------------------------------------------------

class IsChefAtelierPourEcriture(IsChefAtelier):
    """
    Role autorise a ecrire sur un objet de production, avec le message RG17
    en francais : la classe mere heriterait le message anglais par defaut de
    DRF, et celui-ci etait auparavant rendu explicite par un PermissionDenied
    manuel dans chaque vue.
    """

    message = (
        "Seul un Chef d'atelier ou l'Administrateur peut creer ou modifier "
        "un objet de production (RG17)."
    )


class LectureOuEcritureChefAtelier:
    """
    Homologue, pour la production, de `LectureOuAdminMixin` du catalogue
    (RG17) : la lecture d'un dossier, d'une etape ou d'une saisie de temps
    reste ouverte a tout utilisateur authentifie (l'Agent SDO et le Magasinier
    suivent l'avancement), l'ecriture est reservee au Chef d'atelier et a
    l'Administrateur.

    P3 : cette restriction etait portee par un test de role recopie dans les
    `perform_update` / `perform_create` de quatre vues. Centralisee ici, une
    cinquieme vue oubliee echoue des la permission au lieu de passer
    inapercue.
    """

    def get_permissions(self):
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated()]
        return [IsChefAtelierPourEcriture()]


class AtelierListView(generics.ListAPIView):
    """Liste des ateliers de reference (SPA, SPB)."""

    queryset = Atelier.objects.select_related("chef_atelier").all()
    serializer_class = AtelierSerializer
    permission_classes = [IsAuthenticated]


class DossierFabricationListCreateView(generics.ListCreateAPIView):
    """
    Liste des dossiers de fabrication (SPA et SPB).
    Tout Chef d'atelier voit et gère les deux ateliers.
    Creation reservee a l'Agent SDO (validation devis).
    """

    queryset = DossierFabrication.objects.select_related(
        "commande", "atelier"
    ).prefetch_related("etapes__poste")
    serializer_class = DossierFabricationSerializer

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAgentSDO()]
        return [IsAuthenticated()]


class DossierFabricationDetailView(LectureOuEcritureChefAtelier, generics.RetrieveUpdateAPIView):
    """Lecture pour tout authentifie ; statut modifiable par un Chef d'atelier
    (SPA/SPB) ou l'Admin (RG17)."""

    queryset = DossierFabrication.objects.select_related(
        "commande", "atelier"
    ).prefetch_related("etapes__poste")
    serializer_class = DossierFabricationSerializer


class EtapeProductionListCreateView(LectureOuEcritureChefAtelier, generics.ListCreateAPIView):
    """
    Liste des etapes de production. Correctif : la lecture etait reservee au
    seul Chef d'atelier (IsChefAtelier), empechant l'Agent SDO ou le
    Magasinier de consulter l'avancement - desormais ouverte a tout
    utilisateur authentifie, comme pour les dossiers de fabrication.
    La creation reste reservee au Chef d'atelier (et l'Admin), et un Chef
    d'atelier ne voit/ne peut creer que les etapes des dossiers de son
    propre atelier (correctif : aucune verification d'appartenance
    n'existait auparavant).
    """

    queryset = EtapeProduction.objects.select_related("dossier", "dossier__atelier").all()
    serializer_class = EtapeProductionSerializer


class EtapeProductionDetailView(
    LectureOuEcritureChefAtelier, generics.RetrieveUpdateAPIView
):
    """
    Consultation et mise a jour d'une etape de production : lecture ouverte a
    tout utilisateur authentifie, modification reservee au Chef d'atelier
    (ou l'Admin) comme pour les dossiers de fabrication (RG17).
    """

    queryset = EtapeProduction.objects.select_related("dossier", "dossier__atelier").all()
    serializer_class = EtapeProductionSerializer


# ------------------------------------------------------------------
# Stock : Articles et mouvements
# ------------------------------------------------------------------

class ArticleListCreateView(generics.ListCreateAPIView):
    """Liste et creation des articles de stock - reservees au Magasinier (et Admin)."""

    queryset = Article.objects.all()
    serializer_class = ArticleSerializer
    permission_classes = [IsMagasinier]


class ArticleDetailView(generics.RetrieveUpdateAPIView):
    """
    Consultation et mise a jour d'un article. La quantite en stock reste
    en lecture seule ici (cf. ArticleSerializer) : elle ne change que via
    la creation d'un MouvementStock, pour garantir la tracabilite.
    """

    queryset = Article.objects.all()
    serializer_class = ArticleSerializer
    permission_classes = [IsMagasinier]


class MouvementStockListCreateView(generics.ListCreateAPIView):
    """
    Liste et creation des mouvements de stock - reservees au Magasinier
    (et Admin). La verification de disponibilite (RG11) est faite dans le
    modele (atomique) ; une ValidationError Django est convertie en erreur
    DRF 400 pour que le frontend reçoive un message clair au lieu d'un 500.
    """

    queryset = MouvementStock.objects.select_related("article", "dossier").all()
    serializer_class = MouvementStockSerializer
    permission_classes = [IsMagasinier]

    def perform_create(self, serializer):
        from django.core.exceptions import ValidationError as DjangoValidationError
        from rest_framework.exceptions import ValidationError as DRFValidationError

        try:
            serializer.save(valide_par=self.request.user)
        except DjangoValidationError as exc:
            # RG11 : stock disponible insuffisant, ou autre contrainte métier
            # levée dans MouvementStock.save() / full_clean().
            if hasattr(exc, "message_dict"):
                raise DRFValidationError(exc.message_dict)
            messages = getattr(exc, "messages", None) or [str(exc)]
            raise DRFValidationError({"detail": messages})


# ------------------------------------------------------------------
# Options de devis, details matiere/operation, executions
# ------------------------------------------------------------------

class OptionDevisListCreateView(generics.ListCreateAPIView):
    """
    Liste et creation des options de personnalisation d'un devis (RG33).
    Accessible en lecture a tout utilisateur authentifie ;
    creation reservee a l'Agent SDO (et l'Administrateur).
    """

    queryset = OptionDevis.objects.select_related("devis").all()
    serializer_class = OptionDevisSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        devis_id = self.request.query_params.get("devis")
        if devis_id:
            queryset = queryset.filter(devis_id=devis_id)
        return queryset

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAgentSDO()]
        return [IsAuthenticated()]


class OptionDevisDetailView(generics.RetrieveUpdateDestroyAPIView):
    """
    Consultation, modification et suppression d'une option de devis.
    Corrige une absence : seule la creation etait exposee jusqu'ici, alors
    que l'Agent SDO doit pouvoir ajuster ou retirer une personnalisation
    tant que le devis n'est pas valide (UC-13, RG16).
    """

    queryset = OptionDevis.objects.select_related("devis").all()
    serializer_class = OptionDevisSerializer
    permission_classes = [IsAgentSDO]

    def perform_update(self, serializer):
        self._verifier_devis_modifiable(serializer.instance)
        serializer.save()

    def perform_destroy(self, instance):
        self._verifier_devis_modifiable(instance)
        devis = instance.devis
        instance.delete()
        devis.recalculer_et_sauvegarder_prix_revient()

    @staticmethod
    def _verifier_devis_modifiable(option):
        if option.devis.valide:
            raise PermissionDenied(
                "Un devis déjà validé ne peut plus être modifié (RG16, UC-13)."
            )


class LigneMatiereDevisListCreateView(generics.ListCreateAPIView):
    """
    Liste et creation des lignes matiere d'une ligne de devis (RG39).
    Accessible en lecture a tout utilisateur authentifie ;
    creation reservee a l'Agent SDO.
    """

    queryset = LigneMatiereDevis.objects.select_related("article", "ligne_devis").all()
    serializer_class = LigneMatiereDevisSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        ligne_devis_id = self.request.query_params.get("ligne_devis")
        if ligne_devis_id:
            queryset = queryset.filter(ligne_devis_id=ligne_devis_id)
        return queryset

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAgentSDO()]
        return [IsAuthenticated()]


class LigneMatiereDevisDetailView(generics.RetrieveUpdateDestroyAPIView):
    """
    Consultation, ajustement et suppression d'une ligne matière du devis
    (RG39). Corrige une absence : seule la création était exposée, alors
    que l'Agent SDO doit pouvoir ajuster la quantité estimée (ex. suite à
    une option) tant que le devis n'est pas validé (UC-13, RG16).
    """

    queryset = LigneMatiereDevis.objects.select_related("article", "ligne_devis__devis").all()
    serializer_class = LigneMatiereDevisSerializer
    permission_classes = [IsAgentSDO]

    def perform_update(self, serializer):
        self._verifier_devis_modifiable(serializer.instance)
        serializer.save()

    def perform_destroy(self, instance):
        self._verifier_devis_modifiable(instance)
        devis = instance.ligne_devis.devis
        instance.delete()
        devis.recalculer_et_sauvegarder_prix_revient()

    @staticmethod
    def _verifier_devis_modifiable(ligne):
        if ligne.ligne_devis.devis.valide:
            raise PermissionDenied(
                "Un devis déjà validé ne peut plus être modifié (RG16, UC-13)."
            )


class LigneOperationDevisListCreateView(generics.ListCreateAPIView):
    """
    Liste et creation des lignes operation d'une ligne de devis (RG39).
    Accessible en lecture a tout utilisateur authentifie ;
    creation reservee a l'Agent SDO.
    """

    queryset = LigneOperationDevis.objects.select_related("poste", "ligne_devis").all()
    serializer_class = LigneOperationDevisSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        ligne_devis_id = self.request.query_params.get("ligne_devis")
        if ligne_devis_id:
            queryset = queryset.filter(ligne_devis_id=ligne_devis_id)
        return queryset

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAgentSDO()]
        return [IsAuthenticated()]


class LigneOperationDevisDetailView(generics.RetrieveUpdateDestroyAPIView):
    """
    Consultation, ajustement et suppression d'une ligne opération du devis
    (RG39). Corrige une absence : seule la création était exposée, alors
    que l'Agent SDO doit pouvoir ajuster le temps estimé tant que le devis
    n'est pas validé (UC-13, RG16).
    """

    queryset = LigneOperationDevis.objects.select_related("poste", "ligne_devis__devis").all()
    serializer_class = LigneOperationDevisSerializer
    permission_classes = [IsAgentSDO]

    def perform_update(self, serializer):
        self._verifier_devis_modifiable(serializer.instance)
        serializer.save()

    def perform_destroy(self, instance):
        self._verifier_devis_modifiable(instance)
        devis = instance.ligne_devis.devis
        instance.delete()
        devis.recalculer_et_sauvegarder_prix_revient()

    @staticmethod
    def _verifier_devis_modifiable(ligne):
        if ligne.ligne_devis.devis.valide:
            raise PermissionDenied(
                "Un devis déjà validé ne peut plus être modifié (RG16, UC-13)."
            )


class ExecutionOperationListCreateView(
    LectureOuEcritureChefAtelier, generics.ListCreateAPIView
):
    """
    Liste et creation des executions d'operation sur un poste (RG35, RG38).
    Accessible en lecture a tout utilisateur authentifie ;
    creation reservee au Chef d'atelier (et l'Administrateur).
    """

    queryset = ExecutionOperation.objects.select_related(
        "dossier", "poste", "ligne_operation_devis", "utilisateur"
    ).all()
    serializer_class = ExecutionOperationSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        dossier_id = self.request.query_params.get("dossier")
        if dossier_id:
            queryset = queryset.filter(dossier_id=dossier_id)
        return queryset

    def perform_create(self, serializer):
        # Tout Chef d'atelier peut saisir sur SPA et SPB ; la restriction de
        # role est portee par LectureOuEcritureChefAtelier.
        serializer.save(utilisateur=self.request.user)


class ExecutionOperationDetailView(
    LectureOuEcritureChefAtelier, generics.RetrieveUpdateAPIView
):
    """
    Consultation et mise a jour d'une execution d'operation (RG35) : la
    correction d'un temps reel mal saisi reste reservee au Chef d'atelier
    (SPA/SPB) ou a l'Administrateur.
    """

    queryset = ExecutionOperation.objects.select_related(
        "dossier", "poste", "ligne_operation_devis", "utilisateur"
    ).all()
    serializer_class = ExecutionOperationSerializer