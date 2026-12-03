"""
Module Catalogue (API REST).

Les valeurs de prix et de couts portent ici deux responsabilites distinctes :
la valeur courante (ecriture reservee a l'Administrateur, cf.
LectureOuAdminMixin) et son historique en lecture seule, consulte par tout
utilisateur authentifie (module 3).
"""

from datetime import datetime, time

from rest_framework import generics
from rest_framework.exceptions import ValidationError as DRFValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils.dateparse import parse_date
from django.utils.timezone import make_aware

from apps.utilisateurs.permissions import IsAdmin

from .models import (
    Composant,
    FamilleProduit,
    LigneMatierePremiere,
    LigneOperation,
    ModificationValeurCatalogue,
    PosteDeCharge,
    Produit,
)
from .serializers import (
    ComposantSerializer,
    FamilleProduitSerializer,
    LigneMatierePremiereSerializer,
    LigneOperationSerializer,
    ModificationValeurCatalogueSerializer,
    OperationDisponibleSerializer,
    PosteDeChargeSerializer,
    ProduitEstimationInputSerializer,
    ProduitSerializer,
)
from .services import historiser, justification_de, relever_valeurs


class LectureOuAdminMixin:
    """
    Lecture (GET) ouverte à tout utilisateur authentifié — l'Agent SDO doit
    pouvoir parcourir le catalogue pour créer un devis. Écriture (POST/PUT/
    PATCH/DELETE) réservée à l'Administrateur (RG26 : « ne peuvent être
    définies que par l'Administrateur »).
    """

    def get_permissions(self):
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated()]
        return [IsAdmin()]


class FamilleProduitListCreateView(LectureOuAdminMixin, generics.ListCreateAPIView):
    queryset = FamilleProduit.objects.all()
    serializer_class = FamilleProduitSerializer


class FamilleProduitDetailView(LectureOuAdminMixin, generics.RetrieveUpdateDestroyAPIView):
    queryset = FamilleProduit.objects.all()
    serializer_class = FamilleProduitSerializer


class ProduitListCreateView(LectureOuAdminMixin, generics.ListCreateAPIView):
    queryset = Produit.objects.select_related("famille").prefetch_related(
        "composants__lignes_matiere_premiere__article", "composants__lignes_operation__poste"
    )
    serializer_class = ProduitSerializer

    @transaction.atomic
    def perform_create(self, serializer):
        # Module 3 : la creation d'un produit journalise sa fourchette de marge
        # initiale (RG36), valeur avant vide. La transaction couvre l'objet et
        # son entree de journal : la trace ne peut pas faire defaut.
        produit = serializer.save()
        historiser(produit, None, self.request.user, justification_de(self.request))


class ProduitDetailView(LectureOuAdminMixin, generics.RetrieveUpdateDestroyAPIView):
    queryset = Produit.objects.select_related("famille").prefetch_related(
        "composants__lignes_matiere_premiere__article", "composants__lignes_operation__poste"
    )
    serializer_class = ProduitSerializer

    @transaction.atomic
    def perform_update(self, serializer):
        # Le releve doit preceder `save()` : DRF ecrase les attributs de
        # l'instance en memoire pendant la sauvegarde.
        avant = relever_valeurs(serializer.instance)
        produit = serializer.save()
        historiser(produit, avant, self.request.user, justification_de(self.request))


class ComposantListCreateView(LectureOuAdminMixin, generics.ListCreateAPIView):
    queryset = Composant.objects.select_related("produit")
    serializer_class = ComposantSerializer


class ComposantDetailView(LectureOuAdminMixin, generics.RetrieveUpdateDestroyAPIView):
    queryset = Composant.objects.select_related("produit")
    serializer_class = ComposantSerializer


class PosteDeChargeListCreateView(LectureOuAdminMixin, generics.ListCreateAPIView):
    queryset = PosteDeCharge.objects.all()
    serializer_class = PosteDeChargeSerializer

    @transaction.atomic
    def perform_create(self, serializer):
        # Module 3 : le cout horaire initial du poste est journalise.
        poste = serializer.save()
        historiser(poste, None, self.request.user, justification_de(self.request))


class PosteDeChargeDetailView(LectureOuAdminMixin, generics.RetrieveUpdateDestroyAPIView):
    queryset = PosteDeCharge.objects.all()
    serializer_class = PosteDeChargeSerializer

    @transaction.atomic
    def perform_update(self, serializer):
        # RG37 (boucle de retroaction) : la revision d'un standard est
        # precisement le cas ou l'on doit pouvoir retrouver la valeur d'avant.
        avant = relever_valeurs(serializer.instance)
        poste = serializer.save()
        historiser(poste, avant, self.request.user, justification_de(self.request))


class LigneMatierePremiereListCreateView(LectureOuAdminMixin, generics.ListCreateAPIView):
    queryset = LigneMatierePremiere.objects.select_related("composant", "article")
    serializer_class = LigneMatierePremiereSerializer


class LigneMatierePremiereDetailView(LectureOuAdminMixin, generics.RetrieveUpdateDestroyAPIView):
    queryset = LigneMatierePremiere.objects.select_related("composant", "article")
    serializer_class = LigneMatierePremiereSerializer


class LigneOperationListCreateView(LectureOuAdminMixin, generics.ListCreateAPIView):
    queryset = LigneOperation.objects.select_related("composant", "poste")
    serializer_class = LigneOperationSerializer


class LigneOperationDetailView(LectureOuAdminMixin, generics.RetrieveUpdateDestroyAPIView):
    queryset = LigneOperation.objects.select_related("composant", "poste")
    serializer_class = LigneOperationSerializer


class OperationsDisponiblesView(APIView):
    """
    GET /api/catalogue/operations/

    Liste les libellés d'opération déjà présents dans les gammes du catalogue.
    Le formulaire de composant peut ainsi proposer une sélection au lieu
    d'une saisie libre. Aucun référentiel parallèle n'est créé : la source
    reste LigneOperation. Pour un même libellé, la ligne la plus récente
    fournit le poste et le temps par défaut.

    Lecture ouverte à tout utilisateur authentifié (même règle que le
    catalogue) ; aucun point d'écriture n'est exposé ici.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        operations = {}
        lignes = (
            LigneOperation.objects.select_related("poste")
            .order_by("libelle", "-id")
        )
        for ligne in lignes:
            libelle = (ligne.libelle or "").strip()
            if not libelle:
                continue
            entree = operations.get(libelle)
            if entree is None:
                operations[libelle] = {
                    "libelle": libelle,
                    "poste": ligne.poste_id,
                    "poste_nom": ligne.poste.nom if ligne.poste_id else "",
                    "temps_unitaire": ligne.temps_unitaire,
                    "type_charge": ligne.type_charge,
                    "type_charge_libelle": ligne.get_type_charge_display(),
                    "occurrences": 1,
                }
            else:
                entree["occurrences"] += 1
        donnees = sorted(operations.values(), key=lambda item: item["libelle"].casefold())
        return Response(OperationDisponibleSerializer(donnees, many=True).data)


class HistoriqueValeursCatalogueView(generics.ListAPIView):
    """
    GET /api/catalogue/historique/ - consultation du journal des prix et couts.

    Decision métier confirmée (Phase B, module 3) : la lecture est ouverte a
    tout utilisateur authentifie. L'Agent SDO a besoin de savoir depuis quand
    un cout est valable pour chiffrer un devis, le Chef d'atelier pour
    comprendre un ecart de controle (RG28), le Magasinier pour justifier la
    revision d'un cout unitaire.

    Aucune vue d'ecriture n'existe pour ce journal : il est alimente
    uniquement par les modifications autorisees des valeurs courantes, et le
    modele refuse toute modification ou suppression. Un POST sur cette route
    repond donc 405 (méthode non autorisee), y compris pour l'Administrateur.

    Filtres : cible (code ou liste separee par virgules), cible_id, du, au
    (dates ISO « AAAA-MM-JJ »), utilisateur.
    """

    serializer_class = ModificationValeurCatalogueSerializer
    permission_classes = [IsAuthenticated]

    def _entier(self, nom):
        """Parametre de filtre numerique ; une valeur invalide est ignoree."""
        brut = self.request.query_params.get(nom)
        if brut is None or brut == "":
            return None
        try:
            return int(brut)
        except (TypeError, ValueError):
            return None

    def _borne(self, nom, debut_journee):
        """
        Borne de periode exprimee en date simple. La conversion en date-heure
        avec fuseau evite le lookup `__date`, dont le rendu depend des
        definitions de fuseau de la base.

        Un parametre mal forme est ignore (comme pour les filtres numeriques)
        et ne doit jamais faire echouer la consultation : `parse_date()` leve
        `ValueError` sur les composantes hors plage (mois 13, jour 45) au lieu
        de renvoyer None.
        """
        try:
            date = parse_date(self.request.query_params.get(nom) or "")
        except (TypeError, ValueError):
            return None
        if date is None:
            return None
        heure = time.min if debut_journee else time.max
        return make_aware(datetime.combine(date, heure))

    def get_queryset(self):
        queryset = ModificationValeurCatalogue.objects.select_related("modifie_par").all()

        cible = self.request.query_params.get("cible")
        if cible:
            queryset = queryset.filter(cible__in=[c for c in cible.split(",") if c])

        for nom, champ in (("cible_id", "cible_id"), ("utilisateur", "modifie_par_id")):
            valeur = self._entier(nom)
            if valeur is not None:
                queryset = queryset.filter(**{champ: valeur})

        borne_basse = self._borne("du", True)
        if borne_basse is not None:
            queryset = queryset.filter(date_modification__gte=borne_basse)

        borne_haute = self._borne("au", False)
        if borne_haute is not None:
            queryset = queryset.filter(date_modification__lte=borne_haute)

        return queryset


class EstimerPrixRevientCatalogueView(APIView):
    """
    POST /api/catalogue/estimer/
    Calcule le prix de revient d'un produit du catalogue pour une quantité
    donnée (RG27). Utilisé par le formulaire de création de devis avant
    l'appel complémentaire au module d'estimation IA (apps.ia).
    """

    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = ProduitEstimationInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            resultat = serializer.calculer()
        except DjangoValidationError as exc:
            raise DRFValidationError(exc.messages if hasattr(exc, "messages") else str(exc))
        return Response(resultat)


class ComposantsAReviserView(APIView):
    """
    GET /api/catalogue/composants-a-reviser/
    Réservé à l'Administrateur.

    RG37 : « en cas d'écart significatif et récurrent entre le
    prévisionnel et le réel sur une ligne d'opération ou de matière
    première, les valeurs standards du catalogue doivent être révisées
    pour les commandes futures — boucle de rétroaction ». Cette règle
    n'avait encore aucun support côté API : point d'entrée absent pour que
    l'Administrateur identifie les composants concernés.

    Un composant est signalé dès lors qu'il cumule au moins deux contrôles
    de prix de revient en écart significatif (ControlePrixRevient.
    ecart_significatif = True), ce qui objective le caractère « récurrent »
    de RG37 plutôt qu'un incident isolé.
    """

    SEUIL_OCCURRENCES = 2

    permission_classes = [IsAdmin]

    def get(self, request):
        from django.db.models import Avg, Count

        from apps.controle.models import ControlePrixRevient

        composants = (
            ControlePrixRevient.objects.filter(
                ecart_significatif=True, composant__isnull=False
            )
            .values(
                "composant_id",
                "composant__designation",
                "composant__produit__nom",
            )
            .annotate(
                nombre_ecarts=Count("id"),
                ecart_moyen=Avg("ecart_prix_revient"),
            )
            .filter(nombre_ecarts__gte=self.SEUIL_OCCURRENCES)
            .order_by("-nombre_ecarts")
        )

        donnees = [
            {
                "composant_id": ligne["composant_id"],
                "produit": ligne["composant__produit__nom"],
                "composant": ligne["composant__designation"],
                "nombre_ecarts_significatifs": ligne["nombre_ecarts"],
                "ecart_moyen": ligne["ecart_moyen"],
            }
            for ligne in composants
        ]
        return Response(donnees)